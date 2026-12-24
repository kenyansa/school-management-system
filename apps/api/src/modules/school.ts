import { classInput, departmentInput, groupInput, promoteInput, settingsInput, streamInput, subjectInput, yearInput } from '@school/shared';
import { z } from 'zod';
import { audit } from '../lib/audit.ts';
import { db, isUniqueError, toDate, toDay, type Tx } from '../lib/db.ts';
import { ApiError } from '../lib/errors.ts';
import { route, type Actor } from '../lib/route.ts';

export const getSettings = (tx: Tx = db) => tx.settings.findUniqueOrThrow({ where: { id: 1 } });

export async function currentYear(tx: Tx = db) {
  const year = await tx.academicYear.findFirst({ where: { current: true }, include: { terms: { orderBy: { number: 'asc' } } } });
  if (!year) throw new ApiError(409, 'no_year');
  return year;
}

export const classLabel = (c: { name: string; stream: { name: string } }) => `${c.stream.name} ${c.name}`;

/** Makes a class's groups match its members. Call after anyone joins or leaves a class. */
export async function syncClassGroups(tx: Tx, classId: string) {
  await tx.$executeRaw`
    DELETE FROM group_members gm USING teaching_groups g
    WHERE gm.group_id = g.id AND g.class_id = ${classId}::uuid
      AND NOT EXISTS (SELECT 1 FROM class_memberships m WHERE m.class_id = g.class_id AND m.student_id = gm.student_id AND m."to" IS NULL)`;
  await tx.$executeRaw`
    INSERT INTO group_members (group_id, student_id)
    SELECT g.id, m.student_id FROM teaching_groups g JOIN class_memberships m ON m.class_id = g.class_id AND m."to" IS NULL
    WHERE g.class_id = ${classId}::uuid ON CONFLICT DO NOTHING`;
}

/** Saves a change with its audit entry. A name already in use is a clear refusal. */
const save = <T extends { id: string }>(actor: Actor, action: string, entity: string, body: object, run: (tx: Tx) => Promise<T>) =>
  db
    .$transaction(async (tx) => {
      const row = await run(tx);
      await audit(tx, actor, action, entity, row.id, body as never);
      return { id: row.id };
    })
    .catch((err: unknown) => {
      if (isUniqueError(err)) throw new ApiError(409, 'name_taken');
      if ((err as { code?: string }).code === 'P2025') throw new ApiError(404, 'not_found');
      if ((err as { code?: string }).code === 'P2003') throw new ApiError(400, 'invalid_input');
      throw err;
    });

export const createYear = async (tx: Tx, { year, terms }: z.infer<typeof yearInput>) => {
  await tx.academicYear.updateMany({ data: { current: false } });
  return tx.academicYear.create({
    data: { year, current: true, terms: { create: terms.map((t, i) => ({ number: i + 1, startsOn: toDate(t.startsOn), endsOn: toDate(t.endsOn) })) } },
  });
};

/** "Grade 10 East" one level up is "Grade 11 East". */
const raise = (name: string, level: number) => name.replace(new RegExp(`\\b${level}\\b`), String(level + 1));

/**
 * Starts a new year. Every stream moves up with its classes, class teachers, groups and subject
 * teachers; the final stream finishes; and an empty copy of the lowest stream waits for new
 * students. Those who repeat join the same class name one level down.
 */
export async function promote(tx: Tx, input: z.infer<typeof promoteInput>) {
  const old = await currentYear(tx);
  if (input.year <= old.year) throw new ApiError(409, 'year_not_later');
  if (await tx.exam.count({ where: { term: { yearId: old.id }, state: 'open' } })) throw new ApiError(409, 'exams_not_published');
  const start = toDate(input.terms[0]!.startsOn);
  const dayBefore = new Date(start.getTime() - 86_400_000);
  const next = await createYear(tx, input);
  const streams = await tx.stream.findMany({
    where: { yearId: old.id },
    orderBy: { level: 'asc' },
    include: { classes: { include: { members: { where: { to: null }, include: { student: true } } } }, groups: { include: { members: true } } },
  });
  const repeat = new Set(input.repeat);
  const finalLevel = Math.max(...streams.map((s) => s.level));
  const newClasses = new Map<string, string>(); // "level:class name" → id
  const newStreams = new Map<number, string>();

  const addStream = async (from: (typeof streams)[number], up: boolean) => {
    const level = up ? from.level + 1 : from.level;
    const stream = await tx.stream.create({ data: { yearId: next.id, name: up ? raise(from.name, from.level) : from.name, level, final: level === finalLevel } });
    newStreams.set(level, stream.id);
    for (const c of from.classes) {
      const created = await tx.schoolClass.create({ data: { streamId: stream.id, name: c.name, classTeacherId: up ? c.classTeacherId : null } });
      newClasses.set(`${level}:${c.name}`, created.id);
    }
    return stream;
  };

  for (const s of streams) {
    if (!s.final) await addStream(s, true);
    if (s === streams[0]) await addStream(s, false);
  }
  // Anyone repeating a level that has no new stream needs one, such as a final year repeated alone.
  const place = (level: number, name: string) => {
    const id = newClasses.get(`${level}:${name}`);
    if (!id) throw new ApiError(409, 'no_class_to_repeat', { level, name });
    return id;
  };

  for (const s of streams) {
    for (const c of s.classes) {
      const present = c.members.filter((m) => m.student.status === 'active' || m.student.status === 'away');
      const staying = present.filter((m) => repeat.has(m.studentId));
      const moving = present.filter((m) => !repeat.has(m.studentId));
      if (s.final) {
        // They keep their last class and groups: clearance needs to know who taught them.
        await tx.student.updateMany({ where: { id: { in: moving.map((m) => m.studentId) } }, data: { status: 'finished', leftOn: old.terms[2]!.endsOn } });
      }
      const enter = [...staying.map((m) => [m.studentId, s.level] as const), ...(s.final ? [] : moving.map((m) => [m.studentId, s.level + 1] as const))];
      await tx.classMembership.updateMany({ where: { to: null, studentId: { in: enter.map(([id]) => id) } }, data: { to: dayBefore } });
      await tx.classMembership.createMany({ data: enter.map(([studentId, level]) => ({ studentId, classId: place(level, c.name), from: start })) });
    }
    if (s.final) continue;
    const classNames = new Map(s.classes.map((c) => [c.id, c.name]));
    const gone = new Set(s.classes.flatMap((c) => c.members.filter((m) => repeat.has(m.studentId)).map((m) => m.studentId)));
    for (const g of s.groups) {
      const classId = g.classId && place(s.level + 1, classNames.get(g.classId)!);
      const group = await tx.teachingGroup.create({
        data: { streamId: newStreams.get(s.level + 1)!, classId, subjectId: g.subjectId, teacherId: g.teacherId, name: raise(g.name, s.level) },
      });
      if (classId) await syncClassGroups(tx, classId);
      else {
        const here = new Set(s.classes.flatMap((c) => c.members.filter((m) => m.student.status !== 'transferred' && m.student.status !== 'withdrawn').map((m) => m.studentId)));
        await tx.groupMember.createMany({ data: g.members.filter((m) => here.has(m.studentId) && !gone.has(m.studentId)).map((m) => ({ groupId: group.id, studentId: m.studentId })) });
      }
    }
  }
  return next;
}

export const schoolRoutes = [
  /** Everything about how the school is arranged, for menus and pickers. */
  route('get', '/structure', { access: 'structure.read', query: z.object({ yearId: z.uuid().optional() }) }, async ({ query }) => {
    const [years, departments, subjects, teachers, settings] = await Promise.all([
      db.academicYear.findMany({ orderBy: { year: 'desc' }, include: { terms: { orderBy: { number: 'asc' } } } }),
      db.department.findMany({ orderBy: { name: 'asc' } }),
      db.subject.findMany({ orderBy: { name: 'asc' } }),
      db.user.findMany({ where: { disabledAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      getSettings(),
    ]);
    const yearId = query.yearId ?? years.find((y) => y.current)?.id;
    const streams = yearId
      ? await db.stream.findMany({
          where: { yearId },
          orderBy: { level: 'asc' },
          include: {
            classes: { orderBy: { name: 'asc' }, include: { _count: { select: { members: { where: { to: null } } } } } },
            groups: { orderBy: { name: 'asc' }, include: { _count: { select: { members: true } } } },
          },
        })
      : [];
    return {
      schoolName: settings.schoolName,
      years: years.map((y) => ({ id: y.id, year: y.year, current: y.current, terms: y.terms.map((t) => ({ id: t.id, number: t.number, startsOn: toDay(t.startsOn), endsOn: toDay(t.endsOn) })) })),
      departments,
      subjects,
      teachers,
      streams: streams.map(({ classes, groups, ...s }) => ({
        ...s,
        classes: classes.map(({ _count, ...c }) => ({ ...c, size: _count.members })),
        groups: groups.map(({ _count, ...g }) => ({ ...g, size: _count.members })),
      })),
    };
  }),
  route('get', '/settings', { access: 'settings.manage' }, async () => getSettings()),
  route('put', '/settings', { access: 'settings.manage', body: settingsInput }, async ({ actor, body }) => {
    await db.$transaction(async (tx) => {
      await tx.settings.update({ where: { id: 1 }, data: body });
      await audit(tx, actor, 'updated', 'settings', null, body);
    });
  }),

  /** The first year. Later ones start with a promotion. */
  route('post', '/years', { access: 'structure.write', body: yearInput, status: 201 }, async ({ actor, body }) => {
    if (await db.academicYear.count()) throw new ApiError(409, 'use_promotion');
    return save(actor, 'created', 'year', body, (tx) => createYear(tx, body));
  }),
  route('post', '/years/promote', { access: 'structure.write', body: promoteInput, status: 201 }, ({ actor, body }) =>
    db.$transaction(
      async (tx) => {
        // Two promotions at once would make two new years.
        await tx.$queryRaw`SELECT id FROM academic_years FOR UPDATE`;
        const year = await promote(tx, body);
        await audit(tx, actor, 'promoted', 'year', year.id, { year: body.year, repeat: body.repeat });
        return { id: year.id };
      },
      { timeout: 60_000 },
    ),
  ),
  route('post', '/streams', { access: 'structure.write', body: streamInput, status: 201 }, async ({ actor, body }) => {
    const year = await currentYear();
    return save(actor, 'created', 'stream', body, (tx) => tx.stream.create({ data: { ...body, yearId: year.id } }));
  }),
  route('patch', '/streams/:id', { access: 'structure.write', body: streamInput.pick({ name: true }) }, ({ actor, body, id }) =>
    save(actor, 'updated', 'stream', body, (tx) => tx.stream.update({ where: { id: id() }, data: body })),
  ),
  route('post', '/classes', { access: 'structure.write', body: classInput, status: 201 }, ({ actor, body }) =>
    save(actor, 'created', 'class', body, (tx) => tx.schoolClass.create({ data: body })),
  ),
  route('patch', '/classes/:id', { access: 'structure.write', body: classInput.omit({ streamId: true }).partial() }, ({ actor, body, id }) =>
    save(actor, 'updated', 'class', body, (tx) => tx.schoolClass.update({ where: { id: id() }, data: body })),
  ),
  route('post', '/departments', { access: 'structure.write', body: departmentInput, status: 201 }, ({ actor, body }) =>
    save(actor, 'created', 'department', body, (tx) => tx.department.create({ data: body })),
  ),
  route('patch', '/departments/:id', { access: 'structure.write', body: departmentInput.partial() }, ({ actor, body, id }) =>
    save(actor, 'updated', 'department', body, (tx) => tx.department.update({ where: { id: id() }, data: body })),
  ),
  route('post', '/subjects', { access: 'structure.write', body: subjectInput, status: 201 }, ({ actor, body }) =>
    save(actor, 'created', 'subject', body, (tx) => tx.subject.create({ data: body })),
  ),
  route('put', '/subjects/:id', { access: 'structure.write', body: subjectInput }, ({ actor, body, id }) =>
    save(actor, 'updated', 'subject', body, (tx) => tx.subject.update({ where: { id: id() }, data: body })),
  ),
  route('post', '/groups', { access: 'structure.write', body: groupInput, status: 201 }, ({ actor, body }) =>
    save(actor, 'created', 'group', body, async (tx) => {
      const subject = await tx.subject.findUniqueOrThrow({ where: { id: body.subjectId } });
      const inClass = body.classId ? await tx.schoolClass.findFirst({ where: { id: body.classId, streamId: body.streamId }, include: { stream: true } }) : null;
      if (body.classId ? !inClass : !body.name) throw new ApiError(400, 'invalid_input');
      const group = await tx.teachingGroup.create({ data: { ...body, name: body.name ?? `${classLabel(inClass!)} ${subject.name}` } });
      if (body.classId) await syncClassGroups(tx, body.classId);
      return group;
    }),
  ),
  route('patch', '/groups/:id', { access: 'structure.write', body: groupInput.pick({ name: true, teacherId: true }).partial() }, ({ actor, body, id }) =>
    save(actor, 'updated', 'group', body, (tx) => tx.teachingGroup.update({ where: { id: id() }, data: body })),
  ),
  /** Chooses who takes an elective. */
  route('put', '/groups/:id/members', { access: 'structure.write', body: z.object({ studentIds: z.array(z.uuid()).max(300) }) }, ({ actor, body, id }) =>
    save(actor, 'members_set', 'group', body, async (tx) => {
      const group = await tx.teachingGroup.findUnique({ where: { id: id() } });
      if (!group) throw new ApiError(404, 'not_found');
      if (group.classId) throw new ApiError(409, 'group_follows_class');
      const students = await tx.student.findMany({ where: { id: { in: body.studentIds }, classes: { some: { to: null, class: { streamId: group.streamId } } } }, select: { id: true } });
      if (students.length !== new Set(body.studentIds).size) throw new ApiError(400, 'not_in_stream');
      await tx.groupMember.deleteMany({ where: { groupId: group.id } });
      await tx.groupMember.createMany({ data: students.map((s) => ({ groupId: group.id, studentId: s.id })) });
      return group;
    }),
  ),
];

