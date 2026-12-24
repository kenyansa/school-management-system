import { consentInput, guardianInput, newStudentInput, parseCsv, statusInput, studentInput, studentStatuses } from '@school/shared';
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.ts';
import { audit } from '../lib/audit.ts';
import { db, isUniqueError, toDate, toDay, type Tx } from '../lib/db.ts';
import { ApiError } from '../lib/errors.ts';
import { route, scopes, type Actor } from '../lib/route.ts';
import { studentsFor } from '../lib/scope.ts';
import { classLabel, syncClassGroups } from './school.ts';

export const inClass = { classes: { where: { to: null }, include: { class: { include: { stream: true } } } } } satisfies Prisma.StudentInclude;
type WithClass = Prisma.StudentGetPayload<{ include: typeof inClass }>;

/** What anyone who may look a student up is allowed to see. */
export const summary = (s: WithClass) => ({
  id: s.id,
  admissionNo: s.admissionNo,
  name: s.name,
  status: s.status,
  class: s.classes[0] ? classLabel(s.classes[0].class) : null,
  classId: s.classes[0]?.classId ?? null,
});

export async function findStudent(actor: Actor, id: string, permission: Parameters<typeof studentsFor>[1] = 'student.read') {
  const student = await db.student.findFirst({ where: { AND: [{ id }, studentsFor(actor, permission)] }, include: inClass });
  if (!student) throw new ApiError(404, 'not_found');
  return student;
}

const days = <T extends { bornOn?: string | null; admittedOn?: string }>({ bornOn, admittedOn, ...rest }: T) => ({
  ...rest,
  ...(bornOn !== undefined && { bornOn: bornOn && toDate(bornOn) }),
  ...(admittedOn && { admittedOn: toDate(admittedOn) }),
});

async function addStudent(tx: Tx, { classId, guardians, admittedOn, bornOn, ...input }: z.infer<typeof newStudentInput>) {
  return tx.student.create({
    data: {
      ...input,
      admittedOn: toDate(admittedOn),
      bornOn: bornOn ? toDate(bornOn) : null,
      guardians: { create: guardians },
      classes: { create: { classId, from: toDate(admittedOn) } },
    },
  });
}

const importColumns = ['admission_no', 'name', 'sex', 'class', 'admitted_on', 'born_on', 'pathway', 'guardian_name', 'guardian_phone', 'relationship'] as const;

/** Checks every row first and reports every problem, then saves everything or nothing. */
async function importStudents(actor: Actor, csv: string, save: boolean) {
  const [header = [], ...rows] = parseCsv(csv);
  const names = header.map((h) => h.toLowerCase().replace(/\s+/g, '_'));
  const missing = ['admission_no', 'name', 'sex', 'class', 'admitted_on'].filter((c) => !names.includes(c));
  if (missing.length) throw new ApiError(400, 'missing_columns', { missing, expected: importColumns });
  if (rows.length === 0 || rows.length > 3000) throw new ApiError(400, 'bad_row_count');

  const classes = await db.schoolClass.findMany({ where: { stream: { year: { current: true } } }, include: { stream: true } });
  const classByLabel = new Map(classes.map((c) => [classLabel(c).toLowerCase(), c.id]));
  const taken = new Set((await db.student.findMany({ select: { admissionNo: true } })).map((s) => s.admissionNo));
  const errors: { row: number; problem: string }[] = [];
  const good: z.infer<typeof newStudentInput>[] = [];

  rows.forEach((cells, i) => {
    const row = i + 2; // as a spreadsheet numbers it
    const get = (name: (typeof importColumns)[number]) => cells[names.indexOf(name)] ?? '';
    const classId = classByLabel.get(get('class').toLowerCase());
    if (!classId) errors.push({ row, problem: `There is no class called "${get('class')}"` });
    const sex = { f: 'female', m: 'male' }[get('sex').toLowerCase()] ?? get('sex').toLowerCase();
    const parsed = newStudentInput.safeParse({
      admissionNo: get('admission_no'),
      name: get('name'),
      sex,
      classId: classId ?? '00000000-0000-4000-8000-000000000000',
      admittedOn: get('admitted_on'),
      bornOn: get('born_on') || null,
      pathway: get('pathway'),
      guardians: get('guardian_name') ? [{ name: get('guardian_name'), phone: get('guardian_phone'), relationship: get('relationship') || 'Guardian' }] : [],
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) errors.push({ row, problem: `${issue.path.join('.')}: ${issue.message}` });
      return;
    }
    if (taken.has(parsed.data.admissionNo)) errors.push({ row, problem: `Admission number ${parsed.data.admissionNo} is already used` });
    taken.add(parsed.data.admissionNo);
    good.push(parsed.data);
  });

  if (errors.length || !save) return { rows: rows.length, saved: 0, errors: errors.slice(0, 200) };
  await db.$transaction(
    async (tx) => {
      for (const s of good) await addStudent(tx, s);
      for (const classId of new Set(good.map((s) => s.classId))) await syncClassGroups(tx, classId);
      await audit(tx, actor, 'imported', 'student', null, { count: good.length });
    },
    { timeout: 120_000 },
  );
  return { rows: rows.length, saved: good.length, errors: [] };
}

const refuseTaken = (err: unknown) => {
  throw isUniqueError(err) ? new ApiError(409, 'admission_no_taken') : err;
};

export const studentRoutes = [
  route(
    'get',
    '/students',
    { access: 'student.read', query: z.object({ q: z.string().trim().max(80).default(''), admissionNo: z.string().trim().toUpperCase().max(20).optional(), classId: z.uuid().optional(), status: z.enum(studentStatuses).optional(), page: z.coerce.number().int().min(0).default(0) }) },
    async ({ actor, query: { q, admissionNo, classId, status, page } }) => {
      const where: Prisma.StudentWhereInput = {
        AND: [
          studentsFor(actor, 'student.read'),
          q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { admissionNo: { startsWith: q.toUpperCase() } }] } : {},
          admissionNo ? { admissionNo } : {},
          classId ? { classes: { some: { classId, to: null } } } : {},
          status ? { status } : {},
        ],
      };
      const [total, rows] = await Promise.all([db.student.count({ where }), db.student.findMany({ where, include: inClass, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 60, skip: page * 60 })]);
      return { total, students: rows.map(summary) };
    },
  ),
  /** Everyone in a group's stream, with a mark on those already in the group. */
  route('get', '/groups/:id/candidates', { access: 'structure.write' }, async ({ id }) => {
    const group = await db.teachingGroup.findUnique({ where: { id: id() }, include: { members: true } });
    if (!group) throw new ApiError(404, 'not_found');
    const members = new Set(group.members.map((m) => m.studentId));
    const students = await db.student.findMany({ where: { classes: { some: { to: null, class: { streamId: group.streamId } } }, status: { in: ['active', 'away'] } }, include: inClass, orderBy: { name: 'asc' } });
    return { students: students.map((s) => ({ ...summary(s), member: members.has(s.id) })) };
  }),
  route('get', '/students/:id', { access: 'student.read' }, async ({ actor, id }) => {
    const student = await findStudent(actor, id());
    // A librarian or cashier needs only to recognise the student.
    if (scopes(actor, 'student.read').every((s) => s === 'names')) return summary(student);
    const [guardians, consents, classes, groups] = await Promise.all([
      db.guardian.findMany({ where: { studentId: student.id } }),
      db.consent.findMany({ where: { studentId: student.id }, orderBy: { givenOn: 'desc' } }),
      db.classMembership.findMany({ where: { studentId: student.id }, orderBy: { from: 'asc' }, include: { class: { include: { stream: { include: { year: true } } } } } }),
      db.teachingGroup.findMany({ where: { members: { some: { studentId: student.id } }, stream: { classes: { some: { members: { some: { studentId: student.id, to: null } } } } } }, include: { subject: true, teacher: true }, orderBy: { name: 'asc' } }),
    ]);
    return {
      ...summary(student),
      sex: student.sex,
      bornOn: student.bornOn && toDay(student.bornOn),
      admittedOn: toDay(student.admittedOn),
      nationalNo: student.nationalNo,
      pathway: student.pathway,
      leftOn: student.leftOn && toDay(student.leftOn),
      leftReason: student.leftReason,
      guardians,
      consents: consents.map((c) => ({ ...c, givenOn: toDay(c.givenOn) })),
      classes: classes.map((m) => ({ class: classLabel(m.class), year: m.class.stream.year.year, from: toDay(m.from), to: m.to && toDay(m.to) })),
      subjects: groups.map((g) => ({ groupId: g.id, name: g.subject.name, teacher: g.teacher?.name ?? null })),
    };
  }),
  route('post', '/students', { access: 'student.write', body: newStudentInput, status: 201 }, ({ actor, body }) =>
    db
      .$transaction(async (tx) => {
        const student = await addStudent(tx, body);
        await syncClassGroups(tx, body.classId);
        await audit(tx, actor, 'admitted', 'student', student.id, { admissionNo: body.admissionNo });
        return { id: student.id };
      })
      .catch(refuseTaken),
  ),
  route('patch', '/students/:id', { access: 'student.write', body: studentInput.partial() }, async ({ actor, body, id }) => {
    const student = await findStudent(actor, id());
    await db
      .$transaction(async (tx) => {
        await tx.student.update({ where: { id: student.id }, data: days(body) });
        await audit(tx, actor, 'updated', 'student', student.id, body);
      })
      .catch(refuseTaken);
  }),
  route('post', '/students/:id/class', { access: 'student.write', body: z.object({ classId: z.uuid(), from: z.iso.date() }) }, async ({ actor, body, id }) => {
    const student = await findStudent(actor, id());
    const target = await db.schoolClass.findFirst({ where: { id: body.classId, stream: { year: { current: true } } } });
    const now = student.classes[0];
    if (!target || student.status === 'finished') throw new ApiError(409, 'cannot_move');
    if (now?.classId === target.id) return;
    if (now && toDate(body.from) < now.from) throw new ApiError(400, 'date_too_early');
    await db.$transaction(async (tx) => {
      if (now) await tx.classMembership.update({ where: { id: now.id }, data: { to: toDate(body.from) } });
      await tx.classMembership.create({ data: { studentId: student.id, classId: target.id, from: toDate(body.from) } });
      if (now) await syncClassGroups(tx, now.classId);
      await syncClassGroups(tx, target.id);
      // Electives belong to a stream, so a change of stream ends them.
      if (now && now.class.streamId !== target.streamId) await tx.groupMember.deleteMany({ where: { studentId: student.id, group: { streamId: now.class.streamId, classId: null } } });
      await audit(tx, actor, 'moved_class', 'student', student.id, { from: now?.classId ?? null, to: target.id, on: body.from });
    });
  }),
  route('post', '/students/:id/status', { access: 'student.write', body: statusInput }, async ({ actor, body, id }) => {
    const student = await findStudent(actor, id());
    const next = { active: ['away', 'transferred', 'withdrawn', 'finished'], away: ['active', 'transferred', 'withdrawn'], finished: [], transferred: ['active'], withdrawn: ['active'] }[student.status] as string[];
    if (!next.includes(body.status)) throw new ApiError(409, 'status_not_allowed');
    const leaving = body.status !== 'active' && body.status !== 'away';
    await db.$transaction(async (tx) => {
      await tx.student.update({ where: { id: student.id }, data: { status: body.status, leftOn: leaving ? toDate(body.on) : null, leftReason: leaving ? body.reason : null } });
      await audit(tx, actor, 'status_changed', 'student', student.id, { from: student.status, to: body.status, on: body.on, reason: body.reason });
    });
  }),
  route('post', '/students/:id/guardians', { access: 'student.write', body: guardianInput, status: 201 }, async ({ actor, body, id }) => {
    const student = await findStudent(actor, id());
    return db.$transaction(async (tx) => {
      const guardian = await tx.guardian.create({ data: { ...body, studentId: student.id } });
      await audit(tx, actor, 'guardian_added', 'student', student.id, { guardian: guardian.id });
      return { id: guardian.id };
    });
  }),
  route('put', '/guardians/:id', { access: 'student.write', body: guardianInput }, async ({ actor, body, id }) => {
    await db.$transaction(async (tx) => {
      const old = await tx.guardian.findUnique({ where: { id: id() } });
      if (!old) throw new ApiError(404, 'not_found');
      await tx.guardian.update({ where: { id: old.id }, data: body });
      await audit(tx, actor, 'guardian_updated', 'student', old.studentId, { guardian: old.id, receivesReports: body.receivesReports });
    });
  }),
  route('post', '/students/:id/consents', { access: 'student.write', body: consentInput, status: 201 }, async ({ actor, body, id }) => {
    const student = await findStudent(actor, id());
    return db.$transaction(async (tx) => {
      const consent = await tx.consent.create({ data: { ...body, givenOn: toDate(body.givenOn), studentId: student.id } });
      await audit(tx, actor, 'consent_recorded', 'student', student.id, { purpose: body.purpose });
      return { id: consent.id };
    });
  }),
  route('post', '/students/import', { access: 'student.write', body: z.object({ csv: z.string().min(1).max(1_900_000), save: z.boolean() }) }, ({ actor, body }) => importStudents(actor, body.csv, body.save)),
];

