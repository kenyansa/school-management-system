import { beforeEach, expect, it, vi } from 'vitest';
import { db } from '../src/lib/db.ts';
import { API, buildSchool, type School } from './helpers.ts';

vi.spyOn(console, 'error').mockImplementation(() => {});

let s: School;
let book: { id: string; numbers: string[] };
beforeEach(async () => {
  s = await buildSchool();
  await db.settings.update({ where: { id: 1 }, data: { officeItems: ['School fees'] } });
  book = await s.textbook('ENG', 'Dictionary', 1200);
  await s.achieng.client.post(`${API}/groups/${s.leaversEnglish}/issue`).send({ titleId: book.id, items: [{ studentId: s.dennis, copyNumber: book.numbers[0] }] }).expect(201);
});

const open = (body: object = { streamId: s.form4 }) => s.office.client.post(`${API}/clearances`).send(body).expect(201);
const view = async (id = s.dennis) => (await s.office.client.get(`${API}/clearances/${id}`).expect(200)).body;
const line = async (name: string, id = s.dennis) => (await view(id)).lines.find((l: { name: string }) => l.name === name);
const giveBack = () => s.achieng.client.post(`${API}/returns`).send({ copyNumber: book.numbers[0], condition: 'good' }).expect(200);
const tick = () => s.office.client.post(`${API}/clearances/${s.dennis}/office`).send({ item: 'School fees', done: true }).expect(204);
const decide = (body: object) => s.office.client.post(`${API}/clearances/${s.dennis}/decide`).send(body);
const letter = () => s.office.client.get(`${API}/clearances/${s.dennis}/letter`);

async function lose() {
  const loan = await db.loan.findFirstOrThrow({ where: { closedOn: null } });
  return (await s.achieng.client.post(`${API}/loans/${loan.id}/lost`).send({ note: 'Lost' }).expect(200)).body.chargeId as string;
}
async function pay(chargeId: string) {
  const { body } = await s.finance.client.post(`${API}/payments/manual`).send({ studentId: s.dennis, chargeIds: [chargeId], receipt: 'TLK4ABC123' }).expect(201);
  await s.principal.client.post(`${API}/payments/${body.id}/decide`).send({ confirm: true }).expect(204);
  return body.id as string;
}
const agreement = { reason: 'financial_difficulty', promiseOn: '2026-06-30', note: 'Will pay after harvest' };

it('K1: clears itself when every book is back, then waits for the office', async () => {
  expect((await open()).body).toEqual({ opened: 1 });
  expect((await open()).body).toEqual({ opened: 0 });
  expect(await view()).toMatchObject({ state: 'open' });
  expect((await line('English')).details).toEqual([{ text: `Not returned: Dictionary (${book.numbers[0]})`, owed: 0 }]);
  await giveBack();
  expect(await view()).toMatchObject({ state: 'with_office' });
  expect((await decide({ action: 'clear' }).expect(409)).body.details).toEqual(['School fees']);
  await letter().expect(409);
  await tick();
  await decide({ action: 'clear' }).expect(204);
  expect(await view()).toMatchObject({ state: 'cleared', decidedBy: 'Office' });
  await letter().expect(200).expect('Content-Type', /pdf/);
});

it('K2 and K4: a lost book clears by itself once paid, less any waiver', async () => {
  await open();
  const charge = await lose();
  expect(await line('English')).toMatchObject({ state: 'pending', details: [{ owed: 1200 }] });
  const { body } = await s.achieng.client.post(`${API}/charges/${charge}/waivers`).send({ amount: 700, reason: 'Family lost its income', hardship: true }).expect(201);
  await s.principal.client.post(`${API}/waivers/${body.id}/decide`).send({ approve: true }).expect(204);
  expect(await line('English')).toMatchObject({ state: 'pending', details: [{ owed: 500 }] });
  const id = await pay(charge);
  expect(await db.payment.findUnique({ where: { id } })).toMatchObject({ amount: 500 });
  expect(await view()).toMatchObject({ state: 'with_office', owed: 0 });
});

it('K3: asks the teacher when no issue was ever recorded', async () => {
  await open({ studentId: s.amina });
  expect(await line('Business Studies', s.amina)).toMatchObject({ state: 'needs_check', handler: 'Otieno' });
  const check = (who: School['admin'], subjectId: string, student = s.amina) => who.client.post(`${API}/clearances/${student}/checks`).send({ subjectId });
  await check(s.achieng, s.business).expect(404);
  // Mr Otieno sees his own line only.
  expect((await s.otieno.client.get(`${API}/clearances`)).body[0].lines).toHaveLength(1);
  await check(s.otieno, s.business).expect(204);
  expect(await line('Business Studies', s.amina)).toMatchObject({ state: 'clear', checkedBy: 'Otieno' });
  // Never by hand while something is out.
  await open();
  expect((await check(s.achieng, s.english, s.dennis).expect(409)).body.error).toBe('line_not_waiting');
});

it('K5: nobody approves their own waiver', async () => {
  const charge = await lose();
  await s.admin.client.patch(`${API}/classes/${s.leavers}`).send({ classTeacherId: null });
  await s.admin.client.patch(`${API}/groups/${s.leaversEnglish}`).send({ teacherId: s.principal.id }).expect(200);
  const { body } = await s.principal.client.post(`${API}/charges/${charge}/waivers`).send({ amount: 1200, reason: 'Hardship' }).expect(201);
  expect((await s.principal.client.post(`${API}/waivers/${body.id}/decide`).send({ approve: true }).expect(403)).body.error).toBe('own_waiver');
});

it('K6: a debt never stops a certificate, and is still followed up', async () => {
  await open();
  await lose();
  const receive = (admissionNo: string, number: string) => s.office.client.post(`${API}/certificates`).send({ admissionNo, number, receivedOn: '2026-12-01' });
  await receive('0901', 'KCSE-1').expect(201);
  await receive('0901', 'KCSE-2').expect(409);
  await decide({ action: 'close_with_debt', agreement }).expect(204);
  await letter().expect(200);

  const collect = (body = {}) => s.office.client.post(`${API}/certificates/${s.dennis}/collect`).send({ on: '2026-12-20', collectedBy: 'Dennis', isStudent: true, idSeen: 'National ID', agreement, ...body });
  await collect({ isStudent: false }).expect(400);
  await collect().expect(200, { owed: 1200 });
  await collect().expect(409);
  expect(await db.charge.findFirst()).toMatchObject({ status: 'open', amount: 1200 });
  const { body } = await s.finance.client.get(`${API}/debts`).expect(200);
  expect(body).toMatchObject([{ name: 'Dennis', owed: 1200, guardians: [{ phone: '254712345678' }], agreement: { reason: 'financial_difficulty', promiseOn: '2026-06-30', late: true } }]);
});

it.each(['none', 'open', 'cleared', 'closed_with_debt'] as const)('hands a certificate over whatever the clearance state: %s', async (state) => {
  await lose();
  if (state !== 'none') {
    await open();
    await db.clearance.updateMany({ data: { state } });
  }
  await s.office.client.post(`${API}/certificates`).send({ admissionNo: '0901', number: 'KCSE-1', receivedOn: '2026-12-01' }).expect(201);
  await s.office.client.post(`${API}/certificates/${s.dennis}/collect`).send({ on: '2026-12-20', collectedBy: 'Dennis', isStudent: true, idSeen: 'National ID' }).expect(200, { owed: 1200 });
});

it('K7: a reversed payment opens the clearance again but leaves the certificate', async () => {
  await open();
  const payment = await pay(await lose());
  await tick();
  await decide({ action: 'clear' }).expect(204);
  await s.finance.client.post(`${API}/payments/${payment}/reverse`).send({ note: 'Reversed by M-Pesa' }).expect(204);
  expect(await view()).toMatchObject({ state: 'open', owed: 1200, note: 'Opened again: a payment was reversed' });
});
