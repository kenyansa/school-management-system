import { beforeEach, expect, it, vi } from 'vitest';
import { db, toDate, today } from '../src/lib/db.ts';
import { queryPrompt, sendPrompt } from '../src/modules/daraja.ts';
import { checkDuePayments } from '../src/modules/payments.ts';
import { anonymous, API, buildSchool, type School } from './helpers.ts';

vi.mock('../src/modules/daraja.ts', () => ({ darajaEnabled: true, sendPrompt: vi.fn(), queryPrompt: vi.fn() }));
vi.spyOn(console, 'error').mockImplementation(() => {});

const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
let s: School;
let dictionary: string;
let trade: string;

/** A charge as the lost-item screens create it. */
async function charge(studentId: string, subjectId: string, amount: number, name: string) {
  const title = await db.title.create({ data: { kind: 'textbook', name, subjectId, price: amount, copies: { create: { number: `X-${name}`, state: 'lost' } } }, include: { copies: true } });
  const day = toDate(today());
  const loan = await db.loan.create({ data: { kind: 'textbook', copyId: title.copies[0]!.id, studentId, subjectId, issuedBy: 'x', issuedOn: day, dueOn: day, conditionOut: 'new', outcome: 'lost', closedOn: day } });
  return (await db.charge.create({ data: { studentId, loanId: loan.id, kind: 'textbook', subjectId, description: `Lost: ${name}`, amount } })).id;
}

beforeEach(async () => {
  s = await buildSchool();
  dictionary = await charge(s.amina, s.english, 1200, 'Dictionary');
  trade = await charge(s.amina, s.business, 390, 'Trade');
  let n = 0;
  vi.mocked(sendPrompt).mockReset().mockImplementation(async () => `ws_CO_${++n}`);
  vi.mocked(queryPrompt).mockReset().mockResolvedValue({ status: 'pending' });
});

const prompt = async (chargeIds = [dictionary], who = s.finance) => {
  const res = await who.client.post(`${API}/payments/prompt`).send({ studentId: s.amina, chargeIds, phone: '0712345678' });
  await vi.waitFor(async () => expect(await db.payment.count({ where: { method: 'prompt', status: 'pending', checkoutRequestId: null } })).toBe(0), { timeout: 4000 });
  return res;
};
const mpesaSays = (result: Awaited<ReturnType<typeof queryPrompt>>) => vi.mocked(queryPrompt).mockResolvedValue(result);
const callback = (n: number, { amount = 1200, receipt = 'UAB1CD2EF3' } = {}) =>
  anonymous().post(`${API}/mpesa/callback/${vi.mocked(sendPrompt).mock.calls[n - 1]![0].callbackToken}`).unset('Origin').send({
    Body: { stkCallback: { CheckoutRequestID: `ws_CO_${n}`, ResultCode: 0, CallbackMetadata: { Item: [{ Name: 'Amount', Value: amount }, { Name: 'MpesaReceiptNumber', Value: receipt }, { Name: 'Balance' }] } } },
  });
const payments = () => db.payment.findMany({ orderBy: { number: 'asc' } });
const status = async (id: string) => (await db.charge.findUniqueOrThrow({ where: { id } })).status;
const manual = (receipt = 'TLK4ABC123', chargeIds = [dictionary]) => s.finance.client.post(`${API}/payments/manual`).send({ studentId: s.amina, chargeIds, receipt });

it('P1: counts a message delivered twice once', async () => {
  await prompt().then((r) => expect(r.status).toBe(201));
  expect(vi.mocked(sendPrompt).mock.calls[0]![0]).toMatchObject({ phone: '254712345678', amount: 1200, reference: '1001' });
  mpesaSays({ status: 'paid' });
  await callback(1).expect(200);
  await Promise.all([checkDuePayments(), checkDuePayments()]);
  await callback(1).expect(200);
  await checkDuePayments();
  expect(await payments()).toMatchObject([{ status: 'paid', receipt: 'UAB1CD2EF3' }]);
  expect(await status(dictionary)).toBe('settled');
  expect(await db.auditLog.count({ where: { action: 'payment_confirmed' } })).toBe(1);
});

it('P2: sends one prompt for one charge', async () => {
  const results = await Promise.all([prompt(), prompt([dictionary], s.office)]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(sendPrompt).toHaveBeenCalledTimes(1);
});

it('P3 and P8: settles two charges together without any message', async () => {
  await prompt([dictionary, trade]);
  mpesaSays({ status: 'paid' });
  await checkDuePayments(later(1));
  expect(await payments()).toMatchObject([{ status: 'paid', amount: 1590 }]);
  expect([await status(dictionary), await status(trade)]).toEqual(['settled', 'settled']);
});

it('P4: accepts money that arrives after a failure', async () => {
  await prompt();
  mpesaSays({ status: 'failed', reason: 'no_response' });
  await checkDuePayments(later(1));
  expect(await payments()).toMatchObject([{ status: 'failed', reason: 'no_response' }]);
  mpesaSays({ status: 'paid' });
  await callback(1);
  await checkDuePayments();
  expect(await payments()).toMatchObject([{ status: 'paid' }]);
  expect(await status(dictionary)).toBe('settled');
});

it('P5: money for a charge already settled by hand waits for a refund', async () => {
  await prompt();
  mpesaSays({ status: 'failed', reason: 'no_response' });
  await checkDuePayments(later(1));
  const { body } = await manual().expect(201);
  // Whoever typed the code can't confirm it.
  expect((await s.finance.client.post(`${API}/payments/${body.id}/decide`).send({ confirm: true }).expect(403)).body.error).toBe('own_payment');
  expect(await status(dictionary)).toBe('open');
  await s.principal.client.post(`${API}/payments/${body.id}/decide`).send({ confirm: true }).expect(204);
  expect(await status(dictionary)).toBe('settled');

  mpesaSays({ status: 'paid' });
  await callback(1);
  await checkDuePayments();
  const [late] = await payments();
  expect(late).toMatchObject({ status: 'review', reason: 'already_paid', resolvedAt: null });
  const refund = (amount: number, receipt: string) => s.finance.client.post(`${API}/payments/${late!.id}/refund`).send({ amount, receipt, note: 'Paid twice' });
  await refund(1201, 'REF0000001').expect(409);
  await refund(1200, 'REF0000002').expect(204);
  await refund(1, 'REF0000003').expect(409);
  expect((await payments())[0]!.resolvedAt).not.toBeNull();
});

it('P6: a wrong amount goes to review and the charge stays open', async () => {
  await prompt();
  mpesaSays({ status: 'paid' });
  await callback(1, { amount: 800 });
  await checkDuePayments();
  expect(await payments()).toMatchObject([{ status: 'review', reason: 'wrong_amount', receivedAmount: 800 }]);
  expect(await status(dictionary)).toBe('open');
});

it('P7: believes the status check, not the message', async () => {
  await prompt();
  mpesaSays({ status: 'failed', reason: 'cancelled' });
  await callback(1);
  await checkDuePayments();
  expect(await payments()).toMatchObject([{ status: 'failed', reason: 'cancelled' }]);
  expect(await status(dictionary)).toBe('open');
  await anonymous().post(`${API}/mpesa/callback/guess`).send({}).expect(404);
});

it('asks finance to look when M-Pesa never answers, and keeps the charge held until then', async () => {
  await prompt();
  await db.payment.updateMany({ data: { createdAt: later(-31) } });
  await checkDuePayments(later(1));
  const [p] = await payments();
  expect(p).toMatchObject({ status: 'review', reason: 'no_answer' });
  expect((await prompt()).status).toBe(409);
  await s.finance.client.post(`${API}/payments/${p!.id}/resolve`).send({ note: 'Not on the statement' }).expect(204);
  expect((await prompt()).status).toBe(201);
});

it('stops the sixth prompt to one phone', async () => {
  vi.mocked(sendPrompt).mockRejectedValue(new Error('down'));
  for (let i = 0; i < 5; i++) {
    expect((await prompt()).status).toBe(201);
    await vi.waitFor(async () => expect(await db.paymentCharge.count({ where: { open: true } })).toBe(0));
  }
  expect((await prompt()).body.error).toBe('too_many_prompts');
});

it('refuses a waiver or cancellation while a prompt is open, and frees a rejected code', async () => {
  const { body } = await s.achieng.client.post(`${API}/charges/${dictionary}/waivers`).send({ amount: 700, reason: 'Stolen, police report seen' }).expect(201);
  await prompt();
  expect((await s.principal.client.post(`${API}/waivers/${body.id}/decide`).send({ approve: true }).expect(409)).body.error).toBe('payment_in_progress');
  const loan = (await db.charge.findUniqueOrThrow({ where: { id: dictionary } })).loanId;
  await s.achieng.client.post(`${API}/loans/${loan}/found`).send({ condition: 'good' }).expect(409);

  const first = await manual('TLK4ABC123', [trade]).expect(201);
  await s.principal.client.post(`${API}/payments/${first.body.id}/decide`).send({ confirm: false }).expect(204);
  await manual('TLK4ABC123', [trade]).expect(201);
});

it('limits who can start a payment', async () => {
  expect((await prompt([dictionary], s.librarian)).status).toBe(404); // not a library charge
  await s.achieng.client.post(`${API}/payments/prompt`).send({}).expect(403);
});
