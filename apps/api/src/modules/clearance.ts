import { agreementInput, certificateInput, clearanceDecisionInput, collectInput } from '@school/shared';
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.ts';
import { audit } from '../lib/audit.ts';
import { db, isUniqueError, toDate, toDay, type Tx } from '../lib/db.ts';
import { ApiError } from '../lib/errors.ts';
import { route, scopes, type Actor } from '../lib/route.ts';
import { studentsFor } from '../lib/scope.ts';
import { sendClearanceLetter } from './letters.ts';
import { due, owedBy } from './payments.ts';
import { getSettings } from './school.ts';
import { findStudent, inClass, summary } from './students.ts';

export interface Line {
  /** A subject's id, `library`, or an office item's name. */
  key: string;
  type: 'subject' | 'library' | 'office';
  name: string;
  handler: string | null;
  state: 'clear' | 'pending' | 'needs_check';
  details: { text: string; owed: number }[];
  checkedBy: string | null;
}

const needed = {
  ...inClass,
  clearance: { include: { checks: true } },
  loans: { include: { copy: { include: { title: true } }, subject: { include: { department: { include: { head: true } } } } } },
  charges: { where: { status: 'open' } },
  groups: { include: { group: { include: { subject: { include: { department: { include: { head: true } } } }, teacher: true, stream: { include: { year: true } } } } } },
} satisfies Prisma.StudentInclude;
type Row = Prisma.StudentGetPayload<{ include: typeof needed }>;

/** Works every line out from the records each time, so it can't go out of date. */
function linesOf(s: Row): Line[] {
  const { checks, officeItems } = s.clearance!;
  const check = (key: string) => checks.find((c) => c.key === key)?.checkedBy ?? null;
  const problems = (match: (x: { kind: string; subjectId: string | null }) => boolean) => [
    ...s.loans.filter((l) => !l.closedOn && match(l)).map((l) => ({ text: `Not returned: ${l.copy.title.name} (${l.copy.number})`, owed: 0 })),
    ...s.charges.filter(match).map((c) => ({ text: c.description, owed: due(c) })),
  ];

  // The latest group for a subject says who handles it; without a teacher, the head does.
  const groups = s.groups.map((g) => g.group).sort((a, b) => b.stream.year.year - a.stream.year.year);
  const subjects = new Map<string, { name: string; handler: string | null; lends: boolean }>();
  for (const g of groups) if (!subjects.has(g.subjectId)) subjects.set(g.subjectId, { name: g.subject.name, handler: g.teacher?.name ?? g.subject.department.head?.name ?? null, lends: g.subject.lendsItems });
  for (const l of s.loans) if (l.kind === 'textbook' && l.subject && !subjects.has(l.subjectId!)) subjects.set(l.subjectId!, { name: l.subject.name, handler: l.subject.department.head?.name ?? null, lends: true });

  const lines: Line[] = [...subjects]
    .filter(([id, x]) => x.lends || s.loans.some((l) => l.subjectId === id))
    .map(([id, x]) => {
      const details = problems((p) => p.kind === 'textbook' && p.subjectId === id);
      const known = s.loans.some((l) => l.kind === 'textbook' && l.subjectId === id) || check(id);
      return { key: id, type: 'subject', name: x.name, handler: x.handler, state: details.length ? 'pending' : known ? 'clear' : 'needs_check', details, checkedBy: check(id) };
    });
  lines.sort((a, b) => a.name.localeCompare(b.name));
  const library = problems((p) => p.kind === 'library');
  lines.push({ key: 'library', type: 'library', name: 'Library', handler: 'Librarian', state: library.length ? 'pending' : 'clear', details: library, checkedBy: null });
  for (const item of officeItems) lines.push({ key: item, type: 'office', name: item, handler: 'Clearance office', state: check(item) ? 'clear' : 'pending', details: [], checkedBy: check(item) });
  return lines;
}

function clearanceView(s: Row) {
  const lines = linesOf(s);
  const { state: stored, note, decidedAt, decidedBy } = s.clearance!;
  const departmentsClear = lines.every((l) => l.type === 'office' || l.state === 'clear');
  const state = stored === 'cleared' ? 'cleared' : departmentsClear ? 'with_office' : stored;
  return { student: summary(s), state, note, decidedBy, decidedAt, owed: s.charges.reduce((sum, c) => sum + due(c), 0), lines };
}
export type ClearanceView = ReturnType<typeof clearanceView>;

async function loadClearance(tx: Tx, studentId: string) {
  const student = await tx.student.findFirst({ where: { id: studentId, clearance: { isNot: null } }, include: needed });
  if (!student) throw new ApiError(404, 'not_found');
  return { student, view: clearanceView(student), id: student.clearance!.id };
}

/** Lines someone may see. Subject teachers get their own subject, the librarian the library. */
async function onlyMine(actor: Actor, views: ClearanceView[]) {
  const held = scopes(actor, 'clearance.read');
  if (held.includes('school')) return views;
  const headed = new Set((await db.subject.findMany({ where: { departmentId: { in: actor.departmentIds } } })).map((x) => x.id));
  const taught = new Set((await db.groupMember.findMany({ where: { groupId: { in: actor.groups.map((g) => g.id) } }, include: { group: true } })).map((m) => `${m.studentId}:${m.group.subjectId}`));
  return views.map((v) => {
    const lines = v.lines.filter((l) => (l.type === 'library' ? held.includes('library') : l.type === 'subject' && (headed.has(l.key) || taught.has(`${v.student.id}:${l.key}`))));
    return { ...v, lines, owed: lines.flatMap((l) => l.details).reduce((sum, d) => sum + d.owed, 0) };
  });
}

const addAgreement = async (tx: Tx, actor: Actor, studentId: string, { promiseOn, ...agreement }: z.infer<typeof agreementInput>) => {
  const owed = await owedBy(tx, studentId);
  await tx.debtAgreement.create({ data: { ...agreement, promiseOn: promiseOn ? toDate(promiseOn) : null, owed, studentId, recordedBy: actor.name } });
};

export const clearanceRoutes = [
  /** Opens clearance for a whole stream, or for one student who is leaving early. */
  route('post', '/clearances', { access: 'clearance.office', body: z.object({ streamId: z.uuid().optional(), studentId: z.uuid().optional() }).refine((b) => Boolean(b.streamId) !== Boolean(b.studentId)), status: 201 }, async ({ actor, body }) => {
    const { officeItems } = await getSettings();
    const students = await db.student.findMany({
      where: { clearance: null, ...(body.studentId ? { id: body.studentId } : { status: { in: ['active', 'away', 'finished'] }, classes: { some: { to: null, class: { streamId: body.streamId } } } }) },
      select: { id: true },
    });
    const { count } = await db.$transaction(async (tx) => {
      const opened = await tx.clearance.createMany({ data: students.map((s) => ({ studentId: s.id, officeItems })), skipDuplicates: true });
      await audit(tx, actor, 'opened', 'clearance', null, { ...body, count: opened.count });
      return opened;
    });
    return { opened: count };
  }),
  route('get', '/clearances', { access: 'clearance.read' }, async ({ actor }) => {
    const rows = await db.student.findMany({ where: { AND: [{ clearance: { isNot: null } }, studentsFor(actor, 'clearance.read')] }, include: needed, orderBy: { name: 'asc' }, take: 1500 });
    return onlyMine(actor, rows.map(clearanceView));
  }),
  route('get', '/clearances/:studentId', { access: 'clearance.read' }, async ({ actor, id }) => {
    const student = await findStudent(actor, id('studentId'), 'clearance.read');
    return (await onlyMine(actor, [(await loadClearance(db, student.id)).view]))[0];
  }),
  /** A teacher confirms that nothing was ever given out. Never possible while something is owed. */
  route('post', '/clearances/:studentId/checks', { access: 'clearance.check', body: z.object({ subjectId: z.uuid(), note: z.string().trim().max(200).nullish() }) }, async ({ actor, body, id }) => {
    const student = await findStudent(actor, id('studentId'), 'clearance.check');
    await db.$transaction(async (tx) => {
      const found = await loadClearance(tx, student.id);
      const [mine] = await onlyMine(actor, [found.view]);
      const line = mine!.lines.find((l) => l.key === body.subjectId);
      if (!line) throw new ApiError(404, 'not_found');
      if (line.state !== 'needs_check') throw new ApiError(409, 'line_not_waiting');
      await tx.clearanceCheck.create({ data: { clearanceId: found.id, key: body.subjectId, note: body.note, checkedBy: actor.name } });
      await audit(tx, actor, 'nothing_owed', 'student', student.id, { subject: line.name, note: body.note ?? null });
    });
  }),
  route('post', '/clearances/:studentId/office', { access: 'clearance.office', body: z.object({ item: z.string().max(60), done: z.boolean() }) }, ({ actor, body, id }) =>
    db.$transaction(async (tx) => {
      const { student, id: clearanceId } = await loadClearance(tx, id('studentId'));
      if (!student.clearance!.officeItems.includes(body.item)) throw new ApiError(404, 'not_found');
      if (student.clearance!.state === 'cleared') throw new ApiError(409, 'changed');
      const key = { clearanceId, key: body.item };
      if (body.done) await tx.clearanceCheck.upsert({ where: { clearanceId_key: key }, create: { ...key, checkedBy: actor.name }, update: {} });
      else await tx.clearanceCheck.deleteMany({ where: key });
      await audit(tx, actor, 'office_item', 'student', student.id, body);
    }),
  ),
  route('post', '/clearances/:studentId/decide', { access: 'clearance.office', body: clearanceDecisionInput }, ({ actor, body, id }) =>
    db.$transaction(async (tx) => {
      const studentId = id('studentId');
      // Locks the charges too: a payment being reversed must not slip in between.
      await tx.$queryRaw`SELECT id FROM clearances WHERE student_id = ${studentId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM charges WHERE student_id = ${studentId}::uuid ORDER BY id FOR UPDATE`;
      const { view, id: clearanceId } = await loadClearance(tx, studentId);
      const decided = { decidedBy: actor.name, decidedAt: new Date() };
      if (body.action === 'reopen') {
        await tx.clearance.update({ where: { id: clearanceId }, data: { state: 'open', note: body.note, decidedBy: null, decidedAt: null } });
      } else if (body.action === 'clear') {
        const waiting = view.lines.filter((l) => l.state !== 'clear').map((l) => l.name);
        if (waiting.length) throw new ApiError(409, 'not_clear', waiting);
        await tx.clearance.update({ where: { id: clearanceId }, data: { state: 'cleared', note: null, ...decided } });
      } else {
        if (view.state === 'cleared' || view.state === 'with_office') throw new ApiError(409, 'nothing_owed');
        await addAgreement(tx, actor, studentId, body.agreement);
        await tx.clearance.update({ where: { id: clearanceId }, data: { state: 'closed_with_debt', note: null, ...decided } });
      }
      await audit(tx, actor, body.action, 'clearance', clearanceId, body);
    }),
  ),
  /** A clearance letter, or a statement of what is still owed. */
  route('get', '/clearances/:studentId/letter', { access: 'clearance.office' }, async ({ res, id }) => {
    const { view } = await loadClearance(db, id('studentId'));
    if (view.state === 'open') throw new ApiError(409, 'not_clear', view.lines.filter((l) => l.state !== 'clear').map((l) => l.name));
    if (view.state === 'with_office') throw new ApiError(409, 'not_clear', ['Clearance office']);
    await sendClearanceLetter(res, view);
  }),
  route('post', '/students/:id/agreements', { access: ['clearance.office', 'payment.record'], body: agreementInput, status: 201 }, async ({ actor, body, id }) => {
    const student = await findStudent(actor, id());
    await db.$transaction(async (tx) => {
      await addAgreement(tx, actor, student.id, body);
      await audit(tx, actor, 'debt_agreement', 'student', student.id, body);
    });
  }),

  // Certificates. Nothing below may ever refuse because of money or clearance.
  route('get', '/certificates', { access: 'clearance.office' }, async () => {
    const [{ examBody }, rows] = await Promise.all([
      getSettings(),
      db.certificate.findMany({ orderBy: [{ collectedOn: { sort: 'asc', nulls: 'first' } }, { receivedOn: 'desc' }], take: 1000, include: { student: { include: { ...inClass, charges: { where: { status: 'open' } } } } } }),
    ]);
    return {
      examBody,
      certificates: rows.map(({ student, ...c }) => ({ ...c, receivedOn: toDay(c.receivedOn), collectedOn: c.collectedOn && toDay(c.collectedOn), student: summary(student), owed: student.charges.reduce((sum, x) => sum + due(x), 0) })),
    };
  }),
  route('post', '/certificates', { access: 'clearance.office', body: certificateInput, status: 201 }, async ({ actor, body }) => {
    const student = await db.student.findUnique({ where: { admissionNo: body.admissionNo } });
    if (!student) throw new ApiError(404, 'student_not_found');
    await db
      .$transaction(async (tx) => {
        await tx.certificate.create({ data: { studentId: student.id, number: body.number, receivedOn: toDate(body.receivedOn) } });
        await audit(tx, actor, 'certificate_received', 'student', student.id, { number: body.number });
      })
      .catch((err: unknown) => {
        throw isUniqueError(err) ? new ApiError(409, 'certificate_exists') : err;
      });
    return { studentId: student.id };
  }),
  /**
   * Hands a certificate over. The law bars withholding it, so what is owed is noted and followed
   * up separately, together with anything the family agreed to.
   */
  route('post', '/certificates/:studentId/collect', { access: 'clearance.office', body: collectInput }, ({ actor, body: { agreement, isStudent: _, on, ...body }, id }) =>
    db.$transaction(async (tx) => {
      const studentId = id('studentId');
      const owedThen = await owedBy(tx, studentId);
      const { count } = await tx.certificate.updateMany({ where: { studentId, collectedOn: null }, data: { ...body, collectedOn: toDate(on), owedThen, recordedBy: actor.name } });
      if (!count) throw new ApiError((await tx.certificate.count({ where: { studentId } })) ? 409 : 404, 'changed');
      if (agreement && owedThen > 0) await addAgreement(tx, actor, studentId, agreement);
      await audit(tx, actor, 'certificate_collected', 'student', studentId, { by: body.collectedBy, owedThen });
      return { owed: owedThen };
    }),
  ),
];

