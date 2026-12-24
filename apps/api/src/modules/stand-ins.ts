import { standInInput } from '@school/shared';
import { audit } from '../lib/audit.ts';
import { db, toDate, toDay, today } from '../lib/db.ts';
import { ApiError } from '../lib/errors.ts';
import { route } from '../lib/route.ts';
import { classLabel } from './school.ts';

export const standInRoutes = [
  route('get', '/stand-ins', { access: 'standin.manage' }, async () => {
    const rows = await db.standIn.findMany({ orderBy: [{ from: 'desc' }, { createdAt: 'desc' }], take: 100, include: { user: true, class: { include: { stream: true, classTeacher: true } } } });
    return rows.map((s) => {
      const [from, to] = [toDay(s.from), toDay(s.to)];
      const state = s.endedAt || to < today() ? 'ended' : from > today() ? 'upcoming' : 'active';
      return { id: s.id, class: classLabel(s.class), classTeacher: s.class.classTeacher?.name ?? null, name: s.user.name, from, to, state, namedBy: s.namedBy };
    });
  }),
  route('post', '/stand-ins', { access: 'standin.manage', body: standInInput, status: 201 }, ({ actor, body }) =>
    db.$transaction(async (tx) => {
      if (body.to < today()) throw new ApiError(409, 'stand_in_over');
      // Two people naming someone at once must take turns, or both could pass the check below.
      await tx.$queryRaw`SELECT id FROM classes WHERE id = ${body.classId}::uuid FOR UPDATE`;
      const klass = await tx.schoolClass.findFirst({ where: { id: body.classId, stream: { year: { current: true } } }, include: { stream: true } });
      const user = await tx.user.findFirst({ where: { id: body.userId, disabledAt: null } });
      if (!klass || !user) throw new ApiError(404, 'not_found');
      if (klass.classTeacherId === user.id) throw new ApiError(409, 'already_class_teacher');
      const dates = { from: toDate(body.from), to: toDate(body.to) };
      if (await tx.standIn.count({ where: { classId: klass.id, endedAt: null, from: { lte: dates.to }, to: { gte: dates.from } } })) throw new ApiError(409, 'stand_in_overlaps');
      const { id } = await tx.standIn.create({ data: { classId: klass.id, userId: user.id, ...dates, namedBy: actor.name } });
      await audit(tx, actor, 'stand_in_named', 'class', klass.id, { class: classLabel(klass), name: user.name, from: body.from, to: body.to });
      return { id };
    }),
  ),
  /** Stops one early, or cancels one that has not started. */
  route('post', '/stand-ins/:id/end', { access: 'standin.manage' }, ({ actor, id }) =>
    db.$transaction(async (tx) => {
      const where = { id: id(), endedAt: null, to: { gte: toDate(today()) } };
      const standIn = await tx.standIn.findFirst({ where, include: { user: true, class: { include: { stream: true } } } });
      if (!standIn) throw new ApiError(404, 'not_found');
      const { count } = await tx.standIn.updateMany({ where, data: { endedAt: new Date() } });
      if (!count) throw new ApiError(409, 'changed');
      await audit(tx, actor, 'stand_in_ended', 'class', standIn.classId, { class: classLabel(standIn.class), name: standIn.user.name });
    }),
  ),
];
