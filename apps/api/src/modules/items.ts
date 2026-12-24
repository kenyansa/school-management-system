import { copiesInput, dueDate, issueInput, itemKinds, lendInput, noteInput, percentOf, replaceInput, returnInput, schoolDaysLate, titleInput } from '@school/shared';
import { z } from 'zod';
import type { ItemKind, Prisma } from '../generated/prisma/client.ts';
import { audit } from '../lib/audit.ts';
import { sendCsv } from '../lib/csv.ts';
import { db, isUniqueError, toDate, toDay, today, type Tx } from '../lib/db.ts';
import { ApiError } from '../lib/errors.ts';
import { can, route, scopes, type Actor } from '../lib/route.ts';
import { groupsFor, itemsFor } from '../lib/scope.ts';
import { sendBookList, sendLabels } from './book-print.ts';
import { currentYear, getSettings } from './school.ts';
import { inClass, summary } from './students.ts';

const withCopy = { copy: { include: { title: true } } } satisfies Prisma.LoanInclude;
type LoanRow = Prisma.LoanGetPayload<{ include: typeof withCopy }>;

const loanView = (l: LoanRow) => ({
  id: l.id,
  kind: l.kind,
  title: l.copy.title.name,
  number: l.copy.number,
  issuedOn: toDay(l.issuedOn),
  dueOn: toDay(l.dueOn),
  overdue: !l.closedOn && toDay(l.dueOn) < today(),
  renewals: l.renewals,
  outcome: l.outcome,
  closedOn: l.closedOn && toDay(l.closedOn),
});

const titlesFor = (actor: Actor): Prisma.TitleWhereInput => {
  const held = scopes(actor, 'item.manage');
  const OR: Prisma.TitleWhereInput[] = [];
  if (held.includes('library')) OR.push({ kind: 'library' });
  if (held.includes('department')) OR.push({ kind: 'textbook', subject: { departmentId: { in: actor.departmentIds } } });
  return { OR };
};

async function findTitle(actor: Actor, id: string) {
  const title = await db.title.findFirst({ where: { AND: [{ id }, titlesFor(actor)] }, include: { subject: true } });
  if (!title) throw new ApiError(404, 'not_found');
  return title;
}

/** Whether someone may lend or take back this loan. */
const lendable = (actor: Actor): Prisma.LoanWhereInput => ({ OR: [itemsFor(actor, 'textbook.lend'), itemsFor(actor, 'library.lend')] });

async function findLoan(tx: Tx, actor: Actor, where: Prisma.LoanWhereInput) {
  const loan = await tx.loan.findFirst({ where: { AND: [where, lendable(actor)] }, include: { ...withCopy, student: true } });
  if (!loan) throw new ApiError(404, 'not_found');
  return loan;
}

const lock = (tx: Tx, copyId: string) => tx.$queryRaw`SELECT id FROM copies WHERE id = ${copyId}::uuid FOR UPDATE`;

function addCharge(tx: Tx, loan: LoanRow, description: string, amount: number) {
  return tx.charge.create({ data: { studentId: loan.studentId, loanId: loan.id, kind: loan.kind, subjectId: loan.subjectId, description, amount } });
}

function priceOf(loan: LoanRow) {
  const { price, name } = loan.copy.title;
  if (!price) throw new ApiError(409, 'no_price', { title: name });
  return price;
}

/** Adds numbered copies: MAT-0001, MAT-0002 and so on. */
async function addCopies(tx: Tx, title: { id: string; kind: ItemKind; subject: { code: string } | null }, count: number, condition: Prisma.CopyCreateManyInput['condition']) {
  const prefix = title.kind === 'library' ? 'LIB' : title.subject!.code;
  // Counting and adding must not overlap with someone else doing the same.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`copies:${prefix}`}))`;
  const [row] = await tx.$queryRaw<{ last: number | null }[]>`
    SELECT max(substring(number FROM ${prefix.length + 2}::int)::int) AS last FROM copies WHERE number ~ ${`^${prefix}-[0-9]+$`}`;
  const numbers = Array.from({ length: count }, (_, i) => `${prefix}-${String((row?.last ?? 0) + i + 1).padStart(4, '0')}`);
  await tx.copy.createMany({ data: numbers.map((number) => ({ titleId: title.id, number, condition })) });
  return numbers;
}

const copyTaken = (err: unknown) => {
  throw isUniqueError(err) ? new ApiError(409, 'copy_taken') : err;
};

const loansQuery = z.object({ kind: z.enum(itemKinds).optional(), overdue: z.enum(['1']).optional(), lost: z.enum(['1']).optional() });
async function findLoans(actor: Actor, query: z.infer<typeof loansQuery>, take?: number) {
  const loans = await db.loan.findMany({
    where: { AND: [lendable(actor), query.kind ? { kind: query.kind } : {}, query.lost ? { outcome: 'lost', copy: { state: 'lost' } } : { closedOn: null }, query.overdue ? { dueOn: { lt: toDate(today()) } } : {}] },
    orderBy: { dueOn: 'asc' },
    take,
    include: { ...withCopy, student: { include: inClass } },
  });
  return loans.map((l) => ({ ...loanView(l), student: summary(l.student) }));
}

export const itemRoutes = [
  route('get', '/titles', { access: ['item.manage', 'textbook.lend', 'library.lend'], query: z.object({ kind: z.enum(itemKinds).optional(), subjectId: z.uuid().optional(), q: z.string().trim().max(80).default('') }) }, async ({ actor, query: { q, ...where } }) => {
    const [titles, counts] = await Promise.all([
      db.title.findMany({ where: { ...where, ...(q && { name: { contains: q, mode: 'insensitive' } }) }, orderBy: { name: 'asc' }, take: 300, include: { subject: true } }),
      db.copy.groupBy({ by: ['titleId', 'state'], _count: true }),
    ]);
    const mine = new Set((await db.title.findMany({ where: titlesFor(actor), select: { id: true } })).map((t) => t.id));
    return titles.map((t) => {
      const copies = Object.fromEntries(counts.filter((c) => c.titleId === t.id).map((c) => [c.state, c._count]));
      return { id: t.id, kind: t.kind, name: t.name, author: t.author, isbn: t.isbn, price: t.price, subjectId: t.subjectId, subject: t.subject?.name ?? null, copies, canEdit: mine.has(t.id) };
    });
  }),
  route('post', '/titles', { access: 'item.manage', body: titleInput, status: 201 }, async ({ actor, body }) => {
    const held = scopes(actor, 'item.manage');
    const allowed = body.kind === 'library' ? held.includes('library') : (await db.subject.count({ where: { id: body.subjectId!, departmentId: { in: actor.departmentIds } } })) > 0;
    if (!allowed) throw new ApiError(403, 'not_allowed');
    return db.$transaction(async (tx) => {
      const title = await tx.title.create({ data: body });
      await audit(tx, actor, 'created', 'title', title.id, body);
      return { id: title.id };
    });
  }),
  route('patch', '/titles/:id', { access: 'item.manage', body: z.object({ name: titleInput.shape.name, author: titleInput.shape.author, isbn: titleInput.shape.isbn, price: titleInput.shape.price }).partial() }, async ({ actor, body, id }) => {
    const title = await findTitle(actor, id());
    await db.$transaction(async (tx) => {
      await tx.title.update({ where: { id: title.id }, data: body });
      await audit(tx, actor, 'updated', 'title', title.id, { before: { price: title.price }, after: body });
    });
  }),
  route('post', '/titles/:id/copies', { access: 'item.manage', body: copiesInput, status: 201 }, async ({ actor, body, id }) => {
    const title = await findTitle(actor, id());
    return db.$transaction(async (tx) => {
      const numbers = await addCopies(tx, title, body.count, body.condition);
      await audit(tx, actor, 'copies_added', 'title', title.id, { first: numbers[0]!, count: numbers.length });
      return { numbers };
    });
  }),
  route('get', '/titles/:id/copies', { access: ['item.manage', 'textbook.lend', 'library.lend'] }, async ({ id }) => {
    const copies = await db.copy.findMany({ where: { titleId: id() }, orderBy: { number: 'asc' }, include: { loans: { where: { closedOn: null }, include: { student: { select: { name: true, admissionNo: true } } } } } });
    return copies.map(({ loans, ...c }) => ({ ...c, heldBy: loans[0]?.student ?? null }));
  }),
  /** Barcode labels for a title: all its copies, or the run between two numbers. */
  route('get', '/titles/:id/labels', { access: 'item.manage', query: z.object({ from: z.string().max(20).optional(), to: z.string().max(20).optional() }) }, async ({ actor, id, query, res }) => {
    const title = await findTitle(actor, id());
    const copies = await db.copy.findMany({ where: { titleId: title.id, state: { in: ['available', 'on_loan'] } }, select: { number: true }, orderBy: { number: 'asc' } });
    const numbers = copies.map((c) => c.number);
    const first = query.from ? numbers.indexOf(query.from) : 0;
    const last = query.to ? numbers.indexOf(query.to) : numbers.length - 1;
    if (first < 0 || last < first) throw new ApiError(404, 'copy_not_found');
    await sendLabels(res, title.name, numbers.slice(first, last + 1));
  }),

  // Library desk
  route('get', '/library/desk', { access: 'library.lend', query: z.object({ admissionNo: z.string().trim().toUpperCase().min(1).max(20) }) }, async ({ query }) => {
    const student = await db.student.findUnique({ where: { admissionNo: query.admissionNo }, include: { ...inClass, loans: { where: { closedOn: null, kind: 'library' }, include: withCopy } } });
    if (!student) throw new ApiError(404, 'not_found');
    const settings = await getSettings();
    return { student: summary(student), loans: student.loans.map(loanView), limit: settings.loanLimit, dueOn: dueDate(today(), settings.loanDays, settings.closedDays) };
  }),
  route('post', '/library/loans', { access: 'library.lend', body: lendInput, status: 201 }, async ({ actor, body }) => {
    const settings = await getSettings();
    return db
      .$transaction(async (tx) => {
        // Locking the student makes two desks take turns, so the limit holds.
        await tx.$queryRaw`SELECT id FROM students WHERE id = ${body.studentId}::uuid FOR UPDATE`;
        const student = await tx.student.findUnique({ where: { id: body.studentId }, include: { loans: { where: { closedOn: null, kind: 'library' } } } });
        if (!student) throw new ApiError(404, 'not_found');
        if (student.status !== 'active') throw new ApiError(409, 'student_not_active');
        if (!body.overrideReason) {
          if (student.loans.some((l) => toDay(l.dueOn) < today())) throw new ApiError(409, 'has_overdue');
          if (student.loans.length >= settings.loanLimit) throw new ApiError(409, 'loan_limit', { limit: settings.loanLimit });
        }
        const copy = await tx.copy.findUnique({ where: { number: body.copyNumber }, include: { title: true } });
        if (!copy || copy.title.kind !== 'library') throw new ApiError(404, 'copy_not_found');
        if (copy.state !== 'available') throw new ApiError(409, 'copy_taken');
        const due = dueDate(today(), settings.loanDays, settings.closedDays);
        const loan = await tx.loan.create({ data: { kind: 'library', copyId: copy.id, studentId: student.id, issuedBy: actor.name, issuedOn: toDate(today()), dueOn: toDate(due), conditionOut: copy.condition } });
        await tx.copy.update({ where: { id: copy.id }, data: { state: 'on_loan' } });
        await audit(tx, actor, 'lent', 'loan', loan.id, { copy: copy.number, student: student.admissionNo, override: body.overrideReason });
        return { id: loan.id, dueOn: due };
      })
      .catch(copyTaken);
  }),
  route('post', '/loans/:id/renew', { access: 'library.lend' }, async ({ actor, id }) => {
    const settings = await getSettings();
    return db.$transaction(async (tx) => {
      const loan = await findLoan(tx, actor, { id: id(), kind: 'library', closedOn: null });
      if (toDay(loan.dueOn) < today()) throw new ApiError(409, 'has_overdue');
      if (loan.renewals >= settings.maxRenewals) throw new ApiError(409, 'renewal_limit');
      const dueOn = dueDate(today(), settings.loanDays, settings.closedDays);
      const { count } = await tx.loan.updateMany({ where: { id: loan.id, renewals: loan.renewals, closedOn: null }, data: { renewals: { increment: 1 }, dueOn: toDate(dueOn) } });
      if (!count) throw new ApiError(409, 'changed');
      await audit(tx, actor, 'renewed', 'loan', loan.id, { dueOn });
      return { dueOn };
    });
  }),

  // Textbooks
  route('get', '/groups', { access: ['textbook.lend', 'marks.enter'] }, async ({ actor }) => {
    const groups = await db.teachingGroup.findMany({ where: { OR: [groupsFor(actor, 'textbook.lend'), groupsFor(actor, 'marks.enter')] }, include: { subject: true, teacher: true, stream: { include: { year: true } }, _count: { select: { members: true } } }, orderBy: [{ stream: { year: { year: 'desc' } } }, { name: 'asc' }] });
    return groups.map((g) => ({ id: g.id, name: g.name, subject: g.subject.name, subjectId: g.subjectId, streamId: g.streamId, teacher: g.teacher?.name ?? null, year: g.stream.year.year, size: g._count.members, mine: g.teacherId === actor.id }));
  }),
  route('get', '/groups/:id/books', { access: 'textbook.lend' }, async ({ actor, id }) => {
    const group = await db.teachingGroup.findFirst({ where: { AND: [{ id: id() }, groupsFor(actor, 'textbook.lend')] }, include: { subject: true } });
    if (!group) throw new ApiError(404, 'not_found');
    const [students, titles, year] = await Promise.all([
      db.student.findMany({ where: { groups: { some: { groupId: group.id } } }, orderBy: { name: 'asc' }, include: { ...inClass, loans: { where: { kind: 'textbook', subjectId: group.subjectId, closedOn: null }, include: withCopy } } }),
      db.title.findMany({ where: { kind: 'textbook', subjectId: group.subjectId }, orderBy: { name: 'asc' }, include: { copies: { where: { state: 'available' }, orderBy: { number: 'asc' }, select: { number: true }, take: 200 } } }),
      currentYear(),
    ]);
    return {
      group: { id: group.id, name: group.name, subject: group.subject.name },
      dueOn: toDay(year.terms[2]!.endsOn),
      titles: titles.map((t) => ({ id: t.id, name: t.name, price: t.price, available: t.copies.map((c) => c.number) })),
      students: students.map((s) => ({ ...summary(s), loans: s.loans.map((l) => ({ ...loanView(l), titleId: l.copy.titleId })) })),
    };
  }),
  route('get', '/groups/:id/book-list', { access: 'textbook.lend' }, async ({ actor, id, res }) => {
    const group = await db.teachingGroup.findFirst({ where: { AND: [{ id: id() }, groupsFor(actor, 'textbook.lend')] }, include: { teacher: true } });
    if (!group) throw new ApiError(404, 'not_found');
    const students = await db.student.findMany({ where: { groups: { some: { groupId: group.id } } }, orderBy: { name: 'asc' }, include: { loans: { where: { kind: 'textbook', subjectId: group.subjectId, closedOn: null }, include: withCopy, orderBy: { issuedOn: 'asc' } } } });
    await sendBookList(res, { name: group.name, teacher: group.teacher?.name ?? null }, students.map((s) => ({ name: s.name, admissionNo: s.admissionNo, loans: s.loans.map(loanView) })), today());
  }),
  /** Issues one title to a whole group. Any clash means nothing is saved and every clash is listed. */
  route('post', '/groups/:id/issue', { access: 'textbook.lend', body: issueInput, status: 201 }, async ({ actor, body, id }) => {
    const group = await db.teachingGroup.findFirst({ where: { AND: [{ id: id() }, groupsFor(actor, 'textbook.lend')] }, include: { members: { include: { student: true } } } });
    if (!group) throw new ApiError(404, 'not_found');
    const year = await currentYear();
    const due = body.dueOn ?? toDay(year.terms[2]!.endsOn);
    return db
      .$transaction(async (tx) => {
        const title = await tx.title.findFirst({ where: { id: body.titleId, kind: 'textbook', subjectId: group.subjectId } });
        if (!title) throw new ApiError(404, 'not_found');
        const numbers = body.items.map((i) => i.copyNumber);
        const copies = await tx.copy.findMany({ where: { number: { in: numbers } }, include: { loans: { where: { closedOn: null }, include: { student: true } } } });
        const has = new Set((await tx.loan.findMany({ where: { closedOn: null, copy: { titleId: title.id }, studentId: { in: body.items.map((i) => i.studentId) } } })).map((l) => l.studentId));
        const clashes: { studentId: string; copyNumber: string; problem: string }[] = [];
        const rows: Prisma.LoanCreateManyInput[] = [];
        for (const { studentId, copyNumber } of body.items) {
          const clash = (problem: string) => clashes.push({ studentId, copyNumber, problem });
          const copy = copies.find((c) => c.number === copyNumber);
          const member = group.members.find((m) => m.studentId === studentId);
          if (!member) clash('This student is not in the group');
          else if (has.has(studentId)) clash('Already has a copy of this title');
          else if (!copy || copy.titleId !== title.id) clash('There is no copy of this title with that number');
          else if (numbers.filter((n) => n === copyNumber).length > 1 || body.items.filter((i) => i.studentId === studentId).length > 1) clash('Entered twice');
          else if (copy.loans[0]) clash(`On loan to ${copy.loans[0].student.name}, ${copy.loans[0].student.admissionNo}`);
          else if (copy.state !== 'available') clash(`This copy is ${copy.state.replace('_', ' ')}`);
          else rows.push({ kind: 'textbook', copyId: copy.id, studentId, subjectId: group.subjectId, issuedBy: actor.name, issuedOn: toDate(today()), dueOn: toDate(due), conditionOut: copy.condition });
        }
        if (clashes.length) throw new ApiError(409, 'issue_clashes', clashes);
        await tx.loan.createMany({ data: rows });
        await tx.copy.updateMany({ where: { id: { in: rows.map((r) => r.copyId) } }, data: { state: 'on_loan' } });
        await audit(tx, actor, 'issued', 'group', group.id, { title: title.name, count: rows.length });
        return { issued: rows.length };
      })
      .catch(copyTaken);
  }),

  // Taking things back
  /** The copy decides whose loan closes, whoever is standing at the desk. */
  route('post', '/returns', { access: ['textbook.lend', 'library.lend'], body: returnInput }, async ({ actor, body }) => {
    const settings = await getSettings();
    return db.$transaction(async (tx) => {
      const found = await findLoan(tx, actor, { copy: { number: body.copyNumber }, closedOn: null });
      await lock(tx, found.copyId);
      const loan = await findLoan(tx, actor, { id: found.id, closedOn: null });
      const damaged = body.condition === 'damaged' && loan.conditionOut !== 'damaged';
      const price = damaged && body.charge ? priceOf(loan) : 0;
      await tx.loan.update({ where: { id: loan.id }, data: { closedOn: toDate(today()), conditionIn: body.condition, outcome: damaged ? 'damaged' : 'returned' } });
      await tx.copy.update({ where: { id: loan.copyId }, data: { state: 'available', condition: body.condition } });
      const charges: number[] = [];
      const share = percentOf(price, settings.damagePercent);
      if (share > 0) charges.push((await addCharge(tx, loan, `Damaged: ${loan.copy.title.name} (${loan.copy.number})`, share)).amount);
      if (loan.kind === 'library' && settings.lateFeePerDay > 0) {
        const late = schoolDaysLate(toDay(loan.dueOn), today(), settings.closedDays) * settings.lateFeePerDay;
        const fee = Math.min(late, loan.copy.title.price ?? late);
        if (fee > 0) charges.push((await addCharge(tx, loan, `Late: ${loan.copy.title.name} (${loan.copy.number})`, fee)).amount);
      }
      await audit(tx, actor, 'returned', 'loan', loan.id, { copy: loan.copy.number, condition: body.condition, charges });
      return {
        student: { id: loan.student.id, name: loan.student.name, admissionNo: loan.student.admissionNo },
        title: loan.copy.title.name,
        otherStudent: Boolean(body.expectedStudentId && body.expectedStudentId !== loan.studentId),
        charged: charges.reduce((a, b) => a + b, 0),
      };
    });
  }),
  route('post', '/loans/:id/lost', { access: ['textbook.lend', 'library.lend'], body: noteInput }, ({ actor, body, id }) =>
    db.$transaction(async (tx) => {
      const found = await findLoan(tx, actor, { id: id(), closedOn: null });
      await lock(tx, found.copyId);
      const loan = await findLoan(tx, actor, { id: found.id, closedOn: null });
      const charge = await addCharge(tx, loan, `Lost: ${loan.copy.title.name} (${loan.copy.number})`, priceOf(loan));
      await tx.loan.update({ where: { id: loan.id }, data: { closedOn: toDate(today()), outcome: 'lost' } });
      await tx.copy.update({ where: { id: loan.copyId }, data: { state: 'lost' } });
      await audit(tx, actor, 'lost', 'loan', loan.id, { copy: loan.copy.number, amount: charge.amount, note: body.note });
      return { chargeId: charge.id, amount: charge.amount };
    }),
  ),
  /** A lost copy turned up. An unpaid charge is cancelled; a paid one is left for finance to refund. */
  route('post', '/loans/:id/found', { access: ['textbook.lend', 'library.lend'], body: returnInput.pick({ condition: true }) }, ({ actor, body, id }) =>
    db.$transaction(async (tx) => {
      const loan = await findLoan(tx, actor, { id: id(), outcome: 'lost' });
      await lock(tx, loan.copyId);
      if ((await tx.copy.findUniqueOrThrow({ where: { id: loan.copyId } })).state !== 'lost') throw new ApiError(409, 'changed');
      const refundDue = await cancelCharge(tx, { loanId: loan.id }, 'The lost copy was found');
      await tx.copy.update({ where: { id: loan.copyId }, data: { state: 'available', condition: body.condition } });
      await tx.loan.update({ where: { id: loan.id }, data: { outcome: 'returned', conditionIn: body.condition } });
      await audit(tx, actor, 'found', 'loan', loan.id, { copy: loan.copy.number, refundDue });
      return { refundDue };
    }),
  ),
  /** The family brought the same title. It joins the register and the charge is cancelled. */
  route('post', '/loans/:id/replaced', { access: ['textbook.lend', 'library.lend'], body: replaceInput }, ({ actor, body, id }) =>
    db.$transaction(async (tx) => {
      const loan = await findLoan(tx, actor, { id: id(), outcome: 'lost' });
      if (await cancelCharge(tx, { loanId: loan.id }, 'Replaced with the same title')) throw new ApiError(409, 'already_paid');
      const title = await tx.title.findUniqueOrThrow({ where: { id: loan.copy.titleId }, include: { subject: true } });
      const [number] = await addCopies(tx, title, 1, body.condition);
      const { count } = await tx.loan.updateMany({ where: { id: loan.id, outcome: 'lost' }, data: { outcome: 'returned' } });
      if (!count) throw new ApiError(409, 'changed');
      await audit(tx, actor, 'replaced', 'loan', loan.id, { old: loan.copy.number, new: number!, note: body.note });
      return { number };
    }),
  ),

  route('get', '/loans', { access: ['textbook.lend', 'library.lend'], query: loansQuery }, ({ actor, query }) => findLoans(actor, query, 500)),
  route('get', '/loans.csv', { access: ['textbook.lend', 'library.lend'], query: loansQuery }, async ({ actor, query, res }) => {
    const loans = await findLoans(actor, query);
    await sendCsv(res, actor, {
      name: `${query.lost ? 'lost items' : query.overdue ? 'overdue items' : 'items on loan'} ${today()}`,
      entity: 'loan',
      rows: [['Admission no.', 'Name', 'Class', 'Item', 'Copy', 'Kind', 'Issued', 'Due', 'Overdue'], ...loans.map((l) => [l.student.admissionNo, l.student.name, l.student.class, l.title, l.number, l.kind, l.issuedOn, l.dueOn, l.overdue ? 'Yes' : 'No'])],
    });
  }),
  route('get', '/students/:id/items', { access: 'charge.read' }, async ({ actor, id }) => {
    const studentId = id();
    const [loans, charges] = await Promise.all([
      db.loan.findMany({ where: { AND: [{ studentId }, itemsFor(actor, 'charge.read')] }, orderBy: { issuedOn: 'desc' }, include: withCopy }),
      db.charge.findMany({ where: { AND: [{ studentId }, itemsFor(actor, 'charge.read')] }, orderBy: { createdAt: 'desc' } }),
    ]);
    return { loans: loans.map(loanView), charges, canLend: can(actor, 'textbook.lend') || can(actor, 'library.lend') };
  }),
];

/**
 * Cancels a loan's open charges. Returns true when one was already paid, so money may be owed back.
 */
async function cancelCharge(tx: Tx, where: { loanId: string }, note: string) {
  const charges = await tx.$queryRaw<{ id: string; status: string; paid: boolean }[]>`
    SELECT id::text, status::text, amount > waived AS paid FROM charges WHERE loan_id = ${where.loanId}::uuid ORDER BY id FOR UPDATE`;
  if (await tx.paymentCharge.count({ where: { open: true, chargeId: { in: charges.map((c) => c.id) } } })) throw new ApiError(409, 'payment_in_progress');
  await tx.charge.updateMany({ where: { ...where, status: 'open' }, data: { status: 'cancelled', note } });
  return charges.some((c) => c.status === 'settled' && c.paid);
}
