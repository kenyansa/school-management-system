import { manualPaymentInput, noteInput, promptInput, refundInput, waiverDecisionInput, waiverInput, type PaymentReason } from '@school/shared';
import { z } from 'zod';
import type { Payment, Prisma } from '../generated/prisma/client.ts';
import { audit } from '../lib/audit.ts';
import { sendCsv } from '../lib/csv.ts';
import { db, isUniqueError, toDay, today, type Tx } from '../lib/db.ts';
import { ApiError } from '../lib/errors.ts';
import { limitTo } from '../lib/rate-limit.ts';
import { route, scopes, type Actor } from '../lib/route.ts';
import { itemsFor } from '../lib/scope.ts';
import { hashToken, newToken } from '../lib/tokens.ts';
import { darajaEnabled, queryPrompt, sendPrompt } from './daraja.ts';
import { sendReceipt } from './letters.ts';
import { inClass, summary } from './students.ts';

// Adapted from the fish-point project, where one payment settles one order. Here it settles charges.

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** After this long without an answer from M-Pesa, finance has to look. */
const GIVE_UP_MS = 30 * MINUTE;
const MAX_PROMPTS_PER_PHONE = 5;
const fromNow = (ms: number) => new Date(Date.now() + ms);

export const due = (c: { amount: number; waived: number }) => c.amount - c.waived;

/** Locks charges until the transaction ends. Always in the same order, so transactions can't deadlock. */
export async function lockCharges(tx: Tx, ids: string[]) {
  await tx.$queryRaw`SELECT id FROM charges WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
  return tx.charge.findMany({ where: { id: { in: ids } }, include: { payments: { where: { open: true } } } });
}

/** Checks that these charges can be paid now, and returns them locked. */
async function payable(tx: Tx, actor: Actor, permission: 'payment.start' | 'payment.record', studentId: string, ids: string[]) {
  const allowed = await tx.charge.count({ where: { AND: [{ id: { in: ids }, studentId }, itemsFor(actor, permission)] } });
  if (allowed !== ids.length) throw new ApiError(404, 'not_found');
  const charges = await lockCharges(tx, ids);
  if (charges.some((c) => c.status !== 'open')) throw new ApiError(409, 'cannot_pay');
  if (charges.some((c) => c.payments.length > 0)) throw new ApiError(409, 'payment_in_progress');
  return charges;
}

const links = (charges: { id: string; amount: number; waived: number }[]) => ({ create: charges.map((c) => ({ chargeId: c.id, amount: due(c) })) });
const total = (charges: { amount: number; waived: number }[]) => charges.reduce((sum, c) => sum + due(c), 0);

/** Records an attempt, then sends the M-Pesa prompt without making the page wait for M-Pesa. */
async function startPrompt(actor: Actor, { studentId, chargeIds, phone }: z.infer<typeof promptInput>) {
  if (!darajaEnabled) throw new ApiError(503, 'payments_unavailable');
  const callbackToken = newToken();
  const { payment, reference } = await db.$transaction(async (tx) => {
    // Prompts pop up on a phone, so don't let anyone pester a parent with them.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${phone}))`;
    if ((await tx.payment.count({ where: { phone, createdAt: { gte: fromNow(-15 * MINUTE) } } })) >= MAX_PROMPTS_PER_PHONE) throw new ApiError(429, 'too_many_prompts');
    const charges = await payable(tx, actor, 'payment.start', studentId, chargeIds);
    const payment = await tx.payment.create({
      data: {
        method: 'prompt',
        studentId,
        phone,
        amount: total(charges),
        callbackTokenHash: hashToken(callbackToken),
        startedById: actor.id,
        startedBy: actor.name,
        // If the server stops before the prompt is sent, the check below ends this attempt.
        nextCheckAt: fromNow(MINUTE),
        charges: links(charges),
      },
      include: { student: true },
    });
    await audit(tx, actor, 'prompt_sent', 'payment', payment.id, { amount: payment.amount, chargeIds });
    return { payment, reference: payment.student.admissionNo };
  });
  void deliver(payment, phone, reference, callbackToken).catch(console.error);
  return { id: payment.id };
}

async function deliver({ id, amount }: Payment, phone: string, reference: string, callbackToken: string) {
  let checkoutRequestId: string;
  try {
    checkoutRequestId = await sendPrompt({ phone, amount, reference, callbackToken });
  } catch (err) {
    console.error('Payment prompt failed:', err instanceof Error ? err.message : err);
    return fail(id, 'not_sent');
  }
  await db.payment.update({ where: { id }, data: { checkoutRequestId, nextCheckAt: fromNow(5 * SECOND) } });
}

const settled = { nextCheckAt: null };
const release = (tx: Tx, paymentId: string) => tx.paymentCharge.updateMany({ where: { paymentId }, data: { open: false } });

/** True once M-Pesa has confirmed the money, whether or not a charge could use it. */
const moneyConfirmed = (p: Pick<Payment, 'status' | 'reason'>) => p.status === 'paid' || p.status === 'reversed' || (p.status === 'review' && p.reason !== 'no_answer');

const fail = (id: string, reason: PaymentReason) =>
  db.$transaction(async (tx) => {
    const { count } = await tx.payment.updateMany({
      where: { id, OR: [{ status: { in: ['pending', 'failed'] } }, { status: 'review', reason: 'no_answer' }] },
      data: { ...settled, status: 'failed', reason },
    });
    if (count) await release(tx, id);
  });

/** Uses confirmed money: closes the charges, or flags the payment for finance. */
async function settle(tx: Tx, id: string, confirmedBy: string) {
  const { charges: used } = await tx.payment.findUniqueOrThrow({ where: { id }, include: { charges: true } });
  const charges = await lockCharges(tx, used.map((c) => c.chargeId));
  // Read after locking, so the same result handled twice changes nothing.
  const payment = await tx.payment.findUniqueOrThrow({ where: { id }, include: { refunds: true } });
  if (moneyConfirmed(payment) || payment.refunds.length > 0) {
    await tx.payment.update({ where: { id }, data: settled });
    return;
  }
  const changed = used.some((u) => due(charges.find((c) => c.id === u.chargeId)!) !== u.amount);
  const problem: PaymentReason | null =
    payment.receivedAmount !== null && payment.receivedAmount !== payment.amount ? 'wrong_amount' : charges.some((c) => c.status !== 'open') ? 'already_paid' : changed ? 'charge_changed' : null;
  const now = new Date();
  if (problem) {
    await tx.payment.update({ where: { id }, data: { ...settled, status: 'review', reason: problem, resolvedAt: null, paidAt: now } });
    // The money won't be used for these charges, so they can be paid another way.
    await release(tx, id);
  } else {
    await tx.charge.updateMany({ where: { id: { in: charges.map((c) => c.id) } }, data: { status: 'settled', settledAt: now } });
    await tx.payment.update({ where: { id }, data: { ...settled, status: 'paid', reason: null, resolvedAt: null, paidAt: now, confirmedBy } });
    await release(tx, id);
  }
  await audit(tx, null, problem ? 'payment_needs_review' : 'payment_confirmed', 'payment', id, { amount: payment.amount, by: confirmedBy, problem });
}

/** Asks M-Pesa about one payment and settles it, or schedules the next check. */
export async function checkPayment(id: string) {
  const payment = await db.payment.findUniqueOrThrow({ where: { id } });
  if (!payment.checkoutRequestId) return fail(id, 'not_sent');
  const result = await queryPrompt(payment.checkoutRequestId).catch((err: unknown) => {
    console.error('Payment check failed:', err instanceof Error ? err.message : err);
    return { status: 'pending' } as const;
  });
  if (result.status === 'paid') return db.$transaction((tx) => settle(tx, id, 'M-Pesa'));
  if (result.status === 'failed') return fail(id, result.reason);

  const age = Date.now() - payment.createdAt.getTime();
  if (age < GIVE_UP_MS) {
    await db.payment.update({ where: { id }, data: { nextCheckAt: fromNow(age < 2 * MINUTE ? 5 * SECOND : MINUTE) } });
  } else {
    // Still holds its charges: the money may yet turn out to have been taken.
    await db.payment.updateMany({ where: { id, status: { in: ['pending', 'failed'] } }, data: { ...settled, status: 'review', reason: 'no_answer' } });
    await db.payment.updateMany({ where: { id, status: 'review' }, data: settled });
  }
}

export async function checkDuePayments(now = new Date()) {
  const waiting = await db.payment.findMany({ where: { nextCheckAt: { lte: now } }, orderBy: { nextCheckAt: 'asc' }, take: 20, select: { id: true } });
  const results = await Promise.allSettled(waiting.map((p) => checkPayment(p.id)));
  for (const r of results) if (r.status === 'rejected') console.error(r.reason);
}

const callbackBody = z.object({
  Body: z.object({
    stkCallback: z.object({
      CheckoutRequestID: z.string(),
      CallbackMetadata: z.object({ Item: z.array(z.object({ Name: z.string(), Value: z.unknown().optional() })) }).optional(),
    }),
  }),
});

async function findPayment(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM payments WHERE id = ${id}::uuid FOR UPDATE`;
  const payment = await tx.payment.findUnique({ where: { id }, include: { refunds: true, charges: true } });
  if (!payment) throw new ApiError(404, 'not_found');
  return payment;
}

const receiptTaken = (err: unknown) => {
  throw isUniqueError(err) ? new ApiError(409, 'receipt_used') : err;
};

const view = { charges: { include: { charge: true } }, refunds: true, student: { include: inClass } } satisfies Prisma.PaymentInclude;
const paymentView = (p: Prisma.PaymentGetPayload<{ include: typeof view }>) => ({
  id: p.id,
  number: p.number,
  method: p.method,
  amount: p.amount,
  receivedAmount: p.receivedAmount,
  phone: p.phone,
  status: p.status,
  reason: p.reason,
  resolved: p.status !== 'review' || p.resolvedAt !== null,
  note: p.note,
  receipt: p.receipt,
  startedById: p.startedById,
  startedBy: p.startedBy,
  confirmedBy: p.confirmedBy,
  createdAt: p.createdAt,
  paidAt: p.paidAt,
  refunded: p.refunds.reduce((sum, r) => sum + r.amount, 0),
  student: summary(p.student),
  items: p.charges.map((c) => ({ description: c.charge.description, amount: c.amount })),
});

async function findDebts() {
  const students = await db.student.findMany({
    where: { charges: { some: { status: 'open' } } },
    orderBy: { name: 'asc' },
    include: { ...inClass, charges: { where: { status: 'open' } }, guardians: { select: { name: true, phone: true, relationship: true } }, agreements: { orderBy: { createdAt: 'desc' }, take: 1 } },
  });
  return students.map((s) => {
    const a = s.agreements[0];
    const promiseOn = a?.promiseOn ? toDay(a.promiseOn) : null;
    return { ...summary(s), owed: total(s.charges), items: s.charges.map((c) => c.description), guardians: s.guardians, agreement: a ? { reason: a.reason, note: a.note, promiseOn, late: promiseOn !== null && promiseOn < today() } : null };
  });
}

export const paymentRoutes = () => [
  /**
   * M-Pesa's message. It is stored and triggers a check, but never settles a payment by itself:
   * M-Pesa's own answer to the status query does.
   */
  route('post', '/mpesa/callback/:token', { access: 'public', before: [limitTo(600)] }, async ({ req }) => {
    const payment = await db.payment.findUnique({ where: { callbackTokenHash: hashToken(String(req.params.token)) } });
    if (!payment) throw new ApiError(404, 'not_found');
    await db.mpesaMessage.create({ data: { paymentId: payment.id, payload: req.body ?? {} } });
    const { CheckoutRequestID, CallbackMetadata } = callbackBody.parse(req.body).Body.stkCallback;
    if (!payment.checkoutRequestId || payment.checkoutRequestId === CheckoutRequestID) {
      const value = (name: string) => CallbackMetadata?.Item.find((i) => i.Name === name)?.Value;
      const receipt = z.string().min(1).max(40).safeParse(value('MpesaReceiptNumber')).data;
      const amount = z.coerce.number().int().safeParse(value('Amount') ?? undefined).data;
      const taken = receipt && (await db.payment.findUnique({ where: { receipt } }));
      await db.payment.update({
        where: { id: payment.id },
        data: { checkoutRequestId: CheckoutRequestID, nextCheckAt: new Date(), ...(receipt && !taken && { receipt }), ...(amount !== undefined && payment.status !== 'paid' && { receivedAmount: amount }) },
      });
    }
    return { ResultCode: 0, ResultDesc: 'Accepted' };
  }),

  route('get', '/charges', { access: 'charge.read', query: z.object({ status: z.enum(['open', 'settled', 'cancelled']).default('open'), studentId: z.uuid().optional() }) }, async ({ actor, query }) => {
    const charges = await db.charge.findMany({
      where: { AND: [query, itemsFor(actor, 'charge.read')] },
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: { student: { include: inClass }, payments: { where: { open: true }, include: { payment: true } }, waivers: { where: { status: 'pending' } } },
    });
    return charges.map((c) => ({
      id: c.id, description: c.description, amount: c.amount, waived: c.waived, due: due(c), status: c.status, note: c.note, createdAt: c.createdAt, student: summary(c.student),
      paying: c.payments[0] ? c.payments[0].payment.status : null, waiverPending: c.waivers.length > 0,
    }));
  }),
  route('post', '/payments/prompt', { access: 'payment.start', body: promptInput, status: 201 }, ({ actor, body }) => startPrompt(actor, body)),
  /** For when M-Pesa prompts are down. Counts only after a second person checks the statement. */
  route('post', '/payments/manual', { access: 'payment.record', body: manualPaymentInput, status: 201 }, ({ actor, body }) =>
    db
      .$transaction(async (tx) => {
        const charges = await payable(tx, actor, 'payment.record', body.studentId, body.chargeIds);
        const payment = await tx.payment.create({ data: { method: 'manual', studentId: body.studentId, amount: total(charges), receipt: body.receipt, startedById: actor.id, startedBy: actor.name, charges: links(charges) } });
        await audit(tx, actor, 'manual_payment', 'payment', payment.id, { amount: payment.amount, receipt: body.receipt });
        return { id: payment.id };
      })
      .catch(receiptTaken),
  ),
  route('get', '/payments', { access: ['payment.start', 'payment.review'], query: z.object({ status: z.enum(['pending', 'paid', 'failed', 'review', 'reversed']).optional(), studentId: z.uuid().optional() }) }, async ({ actor, query }) => {
    const whole = [...scopes(actor, 'payment.start'), ...scopes(actor, 'payment.review')].includes('school');
    const payments = await db.payment.findMany({ where: { ...query, ...(!whole && { charges: { every: { charge: { kind: 'library' } } } }) }, orderBy: { createdAt: 'desc' }, take: 200, include: view });
    return { promptsOn: darajaEnabled, payments: payments.map(paymentView) };
  }),
  route('post', '/payments/:id/decide', { access: 'payment.review', body: z.object({ confirm: z.boolean() }) }, ({ actor, body, id }) =>
    db.$transaction(async (tx) => {
      const payment = await findPayment(tx, id());
      if (payment.method !== 'manual' || payment.status !== 'pending') throw new ApiError(409, 'changed');
      if (payment.startedById === actor.id) throw new ApiError(403, 'own_payment');
      if (body.confirm) return settle(tx, payment.id, actor.name);
      // The code may be typed again correctly, so it must not stay taken.
      await tx.payment.update({ where: { id: payment.id }, data: { status: 'failed', reason: 'rejected', receipt: null, note: `Code not on the statement: ${payment.receipt}` } });
      await release(tx, payment.id);
      await audit(tx, actor, 'manual_payment_rejected', 'payment', payment.id, { receipt: payment.receipt });
    }),
  ),
  /** Asks M-Pesa once more about a payment that never got an answer. */
  route('post', '/payments/:id/check', { access: 'payment.record' }, async ({ id }) => {
    const payment = await db.payment.findUnique({ where: { id: id() } });
    if (!payment || payment.method !== 'prompt') throw new ApiError(404, 'not_found');
    await checkPayment(payment.id);
  }),
  route('post', '/payments/:id/refund', { access: 'payment.record', body: refundInput, status: 201 }, ({ actor, body, id }) =>
    db
      .$transaction(async (tx) => {
        const payment = await findPayment(tx, id());
        const left = (payment.receivedAmount ?? payment.amount) - payment.refunds.reduce((sum, r) => sum + r.amount, 0);
        if (!moneyConfirmed(payment) || payment.status === 'reversed') throw new ApiError(409, 'nothing_to_refund');
        if (body.amount > left) throw new ApiError(409, 'refund_too_large', { left });
        await tx.refund.create({ data: { ...body, paymentId: payment.id, recordedBy: actor.name } });
        if (payment.status === 'review' && body.amount === left) await tx.payment.update({ where: { id: payment.id }, data: { resolvedAt: new Date() } });
        await audit(tx, actor, 'refund_recorded', 'payment', payment.id, body);
      })
      .catch(receiptTaken),
  ),
  /** Closes a review without a refund, for example when the statement shows no money arrived. */
  route('post', '/payments/:id/resolve', { access: 'payment.record', body: noteInput }, ({ actor, body, id }) =>
    db.$transaction(async (tx) => {
      const payment = await findPayment(tx, id());
      if (payment.status !== 'review' || payment.resolvedAt) throw new ApiError(409, 'changed');
      await tx.payment.update({ where: { id: payment.id }, data: { resolvedAt: new Date(), note: body.note } });
      await release(tx, payment.id);
      await audit(tx, actor, 'review_closed', 'payment', payment.id, body);
    }),
  ),
  /** M-Pesa took the money back. The charges open again, and so does a finished clearance. */
  route('post', '/payments/:id/reverse', { access: 'payment.record', body: noteInput }, ({ actor, body, id }) =>
    db.$transaction(async (tx) => {
      const seen = await tx.payment.findUnique({ where: { id: id() }, include: { charges: true } });
      if (!seen) throw new ApiError(404, 'not_found');
      const ids = seen.charges.map((c) => c.chargeId);
      await lockCharges(tx, ids);
      const payment = await findPayment(tx, id());
      if (payment.status !== 'paid') throw new ApiError(409, 'changed');
      await tx.payment.update({ where: { id: payment.id }, data: { status: 'reversed', note: body.note } });
      await tx.charge.updateMany({ where: { id: { in: ids } }, data: { status: 'open', settledAt: null } });
      await tx.clearance.updateMany({ where: { studentId: payment.studentId, state: 'cleared' }, data: { state: 'open', note: 'Opened again: a payment was reversed' } });
      await audit(tx, actor, 'reversed', 'payment', payment.id, body);
    }),
  ),
  route('get', '/payments/:id/receipt', { access: ['payment.start', 'payment.review'] }, async ({ res, id }) => {
    const payment = await db.payment.findFirst({ where: { id: id(), status: 'paid' }, include: view });
    if (!payment) throw new ApiError(404, 'not_found');
    await sendReceipt(res, paymentView(payment));
  }),

  // Waivers
  route('post', '/charges/:id/waivers', { access: 'waiver.request', body: waiverInput, status: 201 }, ({ actor, body, id }) =>
    db
      .$transaction(async (tx) => {
        const charge = await tx.charge.findFirst({ where: { AND: [{ id: id() }, itemsFor(actor, 'waiver.request')] } });
        if (!charge) throw new ApiError(404, 'not_found');
        if (charge.status !== 'open' || body.amount > due(charge)) throw new ApiError(409, 'waiver_too_large', { left: due(charge) });
        const waiver = await tx.waiver.create({ data: { ...body, chargeId: charge.id, requestedById: actor.id, requestedBy: actor.name } });
        await audit(tx, actor, 'waiver_requested', 'charge', charge.id, body);
        return { id: waiver.id };
      })
      .catch((err: unknown) => {
        throw isUniqueError(err) ? new ApiError(409, 'waiver_pending') : err;
      }),
  ),
  route('get', '/waivers', { access: ['waiver.approve', 'payment.record'] }, async () => {
    const waivers = await db.waiver.findMany({ orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 200, include: { charge: { include: { student: { include: inClass } } } } });
    return waivers.map(({ charge, ...w }) => ({ ...w, description: charge.description, due: due(charge), student: summary(charge.student) }));
  }),
  route('post', '/waivers/:id/decide', { access: 'waiver.approve', body: waiverDecisionInput }, ({ actor, body, id }) =>
    db.$transaction(async (tx) => {
      const waiver = await tx.waiver.findUnique({ where: { id: id() } });
      if (!waiver) throw new ApiError(404, 'not_found');
      if (waiver.requestedById === actor.id) throw new ApiError(403, 'own_waiver');
      const [charge] = await lockCharges(tx, [waiver.chargeId]);
      const { count } = await tx.waiver.updateMany({ where: { id: waiver.id, status: 'pending' }, data: { status: body.approve ? 'approved' : 'rejected', note: body.note, decidedBy: actor.name } });
      if (!count) throw new ApiError(409, 'changed');
      if (body.approve) {
        if (charge!.payments.length) throw new ApiError(409, 'payment_in_progress');
        if (charge!.status !== 'open' || waiver.amount > due(charge!)) throw new ApiError(409, 'waiver_too_large', { left: due(charge!) });
        const done = waiver.amount === due(charge!);
        await tx.charge.update({ where: { id: charge!.id }, data: { waived: { increment: waiver.amount }, ...(done && { status: 'settled', settledAt: new Date() }) } });
      }
      await audit(tx, actor, body.approve ? 'waiver_approved' : 'waiver_rejected', 'charge', waiver.chargeId, { amount: waiver.amount, note: body.note });
    }),
  ),

  /** Everyone who owes money, with what was agreed, so debts are followed up and not forgotten. */
  route('get', '/debts', { access: ['payment.record', 'clearance.office', 'waiver.approve'] }, findDebts),
  route('get', '/debts.csv', { access: ['payment.record', 'clearance.office', 'waiver.approve'] }, async ({ actor, res }) => {
    const debts = await findDebts();
    await sendCsv(res, actor, {
      name: `money owed ${today()}`,
      entity: 'charge',
      rows: [
        ['Admission no.', 'Name', 'Class', 'Status', 'Owes KES', 'For', 'Family', 'Agreed reason', 'Will pay by', 'Date passed', 'Note'],
        ...debts.map((d) => [d.admissionNo, d.name, d.class, d.status, d.owed, d.items.join('; '), d.guardians.map((g) => `${g.name} ${g.phone}`).join('; '), d.agreement?.reason.replaceAll('_', ' ') ?? null, d.agreement?.promiseOn ?? null, d.agreement ? (d.agreement.late ? 'Yes' : 'No') : null, d.agreement?.note ?? null]),
      ],
    });
  }),
];

/** What a student owes now. */
export const owedBy = async (tx: Tx, studentId: string) => total(await tx.charge.findMany({ where: { studentId, status: 'open' } }));

