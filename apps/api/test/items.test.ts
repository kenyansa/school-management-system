import { beforeEach, expect, it } from 'vitest';
import { db, toDate } from '../src/lib/db.ts';
import { API, buildSchool, type School } from './helpers.ts';

let s: School;
beforeEach(async () => {
  s = await buildSchool();
});

const issue = (who: School['admin'], group: string, titleId: string, pairs: [string, string][]) =>
  who.client.post(`${API}/groups/${group}/issue`).send({ titleId, items: pairs.map(([studentId, copyNumber]) => ({ studentId, copyNumber })) });
const loanOf = (number: string) => db.loan.findFirstOrThrow({ where: { copy: { number }, closedOn: null } });
const giveBack = (who: School['admin'], copyNumber: string, extra = {}) => who.client.post(`${API}/returns`).send({ copyNumber, condition: 'good', ...extra });

async function libraryBook(copies = 5, price: number | null = 600) {
  const { body } = await s.librarian.client.post(`${API}/titles`).send({ kind: 'library', name: 'The River and the Source', price }).expect(201);
  const made = await s.librarian.client.post(`${API}/titles/${body.id}/copies`).send({ count: copies }).expect(201);
  return made.body.numbers as string[];
}
const lend = (studentId: string, copyNumber: string, extra = {}) => s.librarian.client.post(`${API}/library/loans`).send({ studentId, copyNumber, ...extra });

it('B3: lends one copy once, even to two people at the same moment', async () => {
  const [copy] = await libraryBook();
  expect(copy).toBe('LIB-0001');
  const results = await Promise.all([lend(s.amina, copy!), lend(s.brian, copy!)]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
});

it('stops at the limit and at an overdue book, unless the librarian gives a reason', async () => {
  const copies = await libraryBook();
  for (const c of copies.slice(0, 3)) await lend(s.amina, c).expect(201);
  expect((await lend(s.amina, copies[3]!).expect(409)).body.error).toBe('loan_limit');
  await lend(s.amina, copies[3]!, { overrideReason: 'Exam project' }).expect(201);
  await db.loan.updateMany({ data: { dueOn: toDate('2026-01-10') } });
  expect((await lend(s.amina, copies[4]!).expect(409)).body.error).toBe('has_overdue');
  await s.librarian.client.post(`${API}/loans/${(await loanOf(copies[0]!)).id}/renew`).expect(409);
});

it('B7: issues to a whole group, or nothing when one copy is taken', async () => {
  const book = await s.textbook('ENG', 'Skills', 780);
  await issue(s.achieng, s.westEnglish, book.id, [[s.chebet, book.numbers[0]!]]).expect(201);
  const clash = await issue(s.achieng, s.eastEnglish, book.id, [[s.amina, book.numbers[1]!], [s.brian, book.numbers[0]!]]).expect(409);
  expect(clash.body.details).toEqual([{ studentId: s.brian, copyNumber: book.numbers[0], problem: 'On loan to Chebet, 1003' }]);
  expect(await db.loan.count()).toBe(1);
  await issue(s.achieng, s.eastEnglish, book.id, [[s.amina, book.numbers[1]!], [s.brian, book.numbers[2]!]]).expect(201);
  // Another subject's teacher can't touch these.
  await issue(s.otieno, s.eastEnglish, book.id, [[s.amina, book.numbers[3]!]]).expect(404);
  await giveBack(s.otieno, book.numbers[1]!).expect(404);
});

it("B6: closes the loan of whoever's copy came back", async () => {
  const book = await s.textbook('ENG', 'Skills', 780);
  await issue(s.achieng, s.eastEnglish, book.id, [[s.amina, book.numbers[0]!], [s.brian, book.numbers[1]!]]);
  const { body } = await giveBack(s.achieng, book.numbers[1]!, { expectedStudentId: s.amina }).expect(200);
  expect(body).toMatchObject({ otherStudent: true, student: { name: 'Brian' } });
  expect((await loanOf(book.numbers[0]!)).studentId).toBe(s.amina);
});

it('B4: charges the price on the day of the loss, and refuses without a price', async () => {
  const book = await s.textbook('ENG', 'Dictionary', null);
  await issue(s.achieng, s.eastEnglish, book.id, [[s.amina, book.numbers[0]!]]);
  const loan = await loanOf(book.numbers[0]!);
  const lose = () => s.achieng.client.post(`${API}/loans/${loan.id}/lost`).send({ note: 'Left on a bus' });
  expect((await lose().expect(409)).body.error).toBe('no_price');
  await s.head.client.patch(`${API}/titles/${book.id}`).send({ price: 1200 }).expect(204);
  expect((await lose().expect(200)).body.amount).toBe(1200);
  await s.head.client.patch(`${API}/titles/${book.id}`).send({ price: 1400 }).expect(204);
  expect(await db.charge.findFirst()).toMatchObject({ amount: 1200, status: 'open' });
  await lose().expect(404); // already closed

  await s.achieng.client.post(`${API}/loans/${loan.id}/found`).send({ condition: 'worn' }).expect(200, { refundDue: false });
  expect(await db.charge.findFirst()).toMatchObject({ status: 'cancelled' });
  expect(await db.copy.findFirst({ where: { number: book.numbers[0] } })).toMatchObject({ state: 'available' });
});

it('accepts a replacement once', async () => {
  const book = await s.textbook('ENG', 'Dictionary', 1200);
  await issue(s.achieng, s.eastEnglish, book.id, [[s.amina, book.numbers[0]!]]);
  const loan = await loanOf(book.numbers[0]!);
  await s.achieng.client.post(`${API}/loans/${loan.id}/lost`).send({ note: 'Lost' }).expect(200);
  const replace = () => s.achieng.client.post(`${API}/loans/${loan.id}/replaced`).send({});
  expect((await replace().expect(200)).body.number).toBe('ENG-0001');
  await replace().expect(404);
  expect(await db.charge.findFirst()).toMatchObject({ status: 'cancelled' });
});

it('B5: charges half for damage, and late fees only when turned on', async () => {
  const book = await s.textbook('BST', 'Trade', 780);
  await issue(s.otieno, s.elective, book.id, [[s.amina, book.numbers[0]!]]).expect(201);
  expect((await giveBack(s.otieno, book.numbers[0]!, { condition: 'damaged', charge: true })).body.charged).toBe(390);

  const [copy] = await libraryBook();
  await db.settings.update({ where: { id: 1 }, data: { lateFeePerDay: 5 } });
  await lend(s.brian, copy!).expect(201);
  await db.loan.updateMany({ where: { kind: 'library' }, data: { dueOn: toDate('2020-01-01') } });
  expect((await giveBack(s.librarian, copy!)).body.charged).toBe(600); // never above the price
  await db.settings.update({ where: { id: 1 }, data: { lateFeePerDay: 0 } });
});

it('keeps charges between the subject and the class teacher', async () => {
  const book = await s.textbook('BST', 'Trade', 780);
  await issue(s.otieno, s.elective, book.id, [[s.amina, book.numbers[0]!], [s.chebet, book.numbers[1]!]]).expect(201);
  const loans = async (who: School['admin'], id: string) => (await who.client.get(`${API}/students/${id}/items`).expect(200)).body.loans.length;
  expect(await loans(s.otieno, s.amina)).toBe(1);
  expect(await loans(s.achieng, s.amina)).toBe(1); // her class teacher
  expect(await loans(s.achieng, s.chebet)).toBe(0); // teaches her English only
});

it('prints labels and the signing list only for those in charge of the books', async () => {
  const { body: title } = await s.librarian.client.post(`${API}/titles`).send({ kind: 'library', name: 'Weep Not, Child', price: 500 }).expect(201);
  const { body: made } = await s.librarian.client.post(`${API}/titles/${title.id}/copies`).send({ count: 30 }).expect(201);
  const pages = async (who: School['admin'], path: string) => {
    const res = await who.client.get(API + path).buffer(true).parse((r, done) => { const all: Buffer[] = []; r.on('data', (c: Buffer) => all.push(c)).on('end', () => done(null, Buffer.concat(all))); }).expect(200).expect('Content-Type', 'application/pdf');
    return (res.body as Buffer).toString('latin1').match(/\/Type \/Page\b(?!s)/g)!.length;
  };
  expect(await pages(s.librarian, `/titles/${title.id}/labels`)).toBe(2);
  expect(await pages(s.librarian, `/titles/${title.id}/labels?from=${made.numbers[3]}&to=${made.numbers[5]}`)).toBe(1);
  await s.librarian.client.get(`${API}/titles/${title.id}/labels?from=LIB-9999`).expect(404);
  await s.head.client.get(`${API}/titles/${title.id}/labels`).expect(404);

  expect(await pages(s.achieng, `/groups/${s.eastEnglish}/book-list`)).toBe(1);
  await s.otieno.client.get(`${API}/groups/${s.eastEnglish}/book-list`).expect(404);
});
