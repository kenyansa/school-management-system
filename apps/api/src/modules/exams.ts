import { activityInput, classCommentInput, correctionInput, cumulative, examInput, marksInput, mean, presets, previousResultInput, principalCommentInput, schemeInput } from '@school/shared';
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.ts';
import { audit } from '../lib/audit.ts';
import { sendCsv } from '../lib/csv.ts';
import { db, isUniqueError, toDate, toDay, today, type Tx } from '../lib/db.ts';
import { ApiError } from '../lib/errors.ts';
import { can, route, scopes, type Actor } from '../lib/route.ts';
import { anyOf, groupsFor, studentsFor } from '../lib/scope.ts';
import { sendReportCards } from './report-card.ts';
import { compute, examInclude, loadExam, published, reportsOf, type FullExam, type Report } from './results.ts';
import { classLabel } from './school.ts';
import { findStudent } from './students.ts';

const membersOf = { members: { where: { student: { status: { in: ['active', 'away', 'finished'] } } }, include: { student: true }, orderBy: { student: { name: 'asc' } } } } satisfies Prisma.TeachingGroupInclude;

async function openSheet(tx: Tx, actor: Actor, examId: string, groupId: string, permission: 'marks.enter' | 'marks.approve' | 'results.read') {
  const exam = await loadExam(tx, examId);
  const group = await tx.teachingGroup.findFirst({ where: { AND: [{ id: groupId, streamId: exam.streamId }, groupsFor(actor, permission)] }, include: { subject: true, ...membersOf } });
  if (!group) throw new ApiError(404, 'not_found');
  // Creating it on first use also gives everyone the same row to lock.
  await tx.$executeRaw`INSERT INTO mark_sheets (exam_id, group_id, entered_by) VALUES (${examId}::uuid, ${groupId}::uuid, '{}') ON CONFLICT DO NOTHING`;
  await tx.$queryRaw`SELECT 1 FROM mark_sheets WHERE exam_id = ${examId}::uuid AND group_id = ${groupId}::uuid FOR UPDATE`;
  const sheet = await tx.markSheet.findUniqueOrThrow({ where: { examId_groupId: { examId, groupId } } });
  return { exam, group, sheet };
}

const mustBeOpen = (exam: FullExam) => {
  if (exam.state === 'published') throw new ApiError(409, 'already_published');
};

/** Student and subject pairs with an empty mark, worded for the screen. */
const missingMarks = (reports: Report[]) => reports.flatMap((r) => r.subjects.filter((s) => s.state === 'incomplete').map((s) => ({ student: r.name, admissionNo: r.admissionNo, subject: s.subject })));

/** Reports the actor may see, without subjects they don't teach. */
async function visible(actor: Actor, exam: FullExam, only: Prisma.StudentWhereInput = {}) {
  const all = await reportsOf(db, exam, { AND: [only, studentsFor(actor, 'results.read')] });
  if (scopes(actor, 'results.read').includes('school')) return all;
  const [mine, taught, headed] = await Promise.all([
    db.classMembership.findMany({ where: { classId: { in: actor.classIds }, to: null }, select: { studentId: true } }),
    db.groupMember.findMany({ where: { groupId: { in: actor.groups.map((g) => g.id) } }, include: { group: true } }),
    db.subject.findMany({ where: { departmentId: { in: actor.departmentIds } }, select: { id: true } }),
  ]);
  const pairs = new Set(taught.map((t) => `${t.studentId}:${t.group.subjectId}`));
  const subjects = new Set(headed.map((s) => s.id));
  // Decided by the class a student is in now, so their class teacher sees every year since admission.
  const inClass = new Set(mine.map((m) => m.studentId));
  return all.map((p) => {
    if (inClass.has(p.report.studentId)) return p;
    const seen = p.report.subjects.filter((s) => subjects.has(s.subjectId) || pairs.has(`${p.report.studentId}:${s.subjectId}`));
    return { ...p, report: { ...p.report, subjects: seen, mean: null, meanGrade: null, overall: null, classComment: '', principalComment: '', activities: [] } };
  });
}

const stats = (percents: number[]) => ({ count: percents.length, mean: mean(percents), highest: percents.length ? Math.max(...percents) : null, lowest: percents.length ? Math.min(...percents) : null });

export const examRoutes = [
  // Grading
  route('get', '/grading', { access: 'structure.read' }, async () => {
    const saved = await db.gradingScheme.findMany({ orderBy: [{ name: 'asc' }, { version: 'desc' }], distinct: ['name'] });
    return { schemes: saved, presets };
  }),
  /** Saves a scheme. An existing name gets a new version; published results keep the old one. */
  route('post', '/grading', { access: 'grading.manage', body: schemeInput, status: 201 }, ({ actor, body }) =>
    db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('grading'))`;
      const last = await tx.gradingScheme.findFirst({ where: { name: body.name }, orderBy: { version: 'desc' } });
      const scheme = await tx.gradingScheme.create({ data: { ...body, version: (last?.version ?? 0) + 1 } });
      if (last) await tx.exam.updateMany({ where: { state: 'open', scheme: { name: body.name } }, data: { schemeId: scheme.id } });
      await audit(tx, actor, 'saved', 'grading', scheme.id, body);
      return { id: scheme.id, version: scheme.version };
    }),
  ),

  // Exams
  route('get', '/exams', { access: ['results.read', 'exam.manage'] }, async () => {
    const exams = await db.exam.findMany({ include: { ...examInclude, sheets: true }, orderBy: [{ term: { startsOn: 'desc' } }, { stream: { level: 'asc' } }] });
    return exams.map((e) => ({ id: e.id, name: `${e.stream.name}, Term ${e.term.number} ${e.term.year.year}`, state: e.state, scheme: e.scheme.name, approved: e.sheets.filter((s) => s.state === 'approved').length }));
  }),
  route('post', '/exams', { access: 'exam.manage', body: examInput, status: 201 }, async ({ actor, body: { parts, commentsDue, ...body } }) => {
    const matches = await db.stream.count({ where: { id: body.streamId, year: { terms: { some: { id: body.termId } } } } });
    if (!matches || !(await db.gradingScheme.count({ where: { id: body.schemeId } }))) throw new ApiError(400, 'invalid_input');
    return db
      .$transaction(async (tx) => {
        const exam = await tx.exam.create({ data: { ...body, commentsDue: commentsDue ? toDate(commentsDue) : null, parts: { create: parts.map((p, position) => ({ ...p, position })) } } });
        await audit(tx, actor, 'created', 'exam', exam.id, { ...body, parts });
        return { id: exam.id };
      })
      .catch((err: unknown) => {
        throw isUniqueError(err) ? new ApiError(409, 'exam_exists') : err;
      });
  }),
  route('get', '/exams/:id', { access: ['results.read', 'exam.manage'] }, async ({ actor, id }) => {
    const exam = await loadExam(db, id());
    const groups = await db.teachingGroup.findMany({ where: { streamId: exam.streamId, ...anyOf(groupsFor(actor, 'marks.enter'), groupsFor(actor, 'marks.approve')) }, include: { subject: true, teacher: true, sheets: { where: { examId: exam.id } }, _count: { select: { members: true } } }, orderBy: { name: 'asc' } });
    const classes = await db.schoolClass.findMany({ where: { streamId: exam.streamId, ...(scopes(actor, 'report.print').includes('school') || can(actor, 'exam.manage') ? {} : { id: { in: actor.classIds } }) }, include: { stream: true }, orderBy: { name: 'asc' } });
    return {
      id: exam.id,
      name: `${exam.stream.name}, Term ${exam.term.number} ${exam.term.year.year}`,
      state: exam.state,
      scheme: { id: exam.schemeId, name: exam.scheme.name, version: exam.scheme.version },
      commentsDue: exam.commentsDue && toDay(exam.commentsDue),
      parts: exam.parts.map((p) => ({ id: p.id, name: p.name, weight: p.weight, maxMark: p.maxMark })),
      classes: classes.map((c) => ({ id: c.id, name: classLabel(c), mine: actor.classIds.includes(c.id) })),
      sheets: groups.map((g) => ({ groupId: g.id, name: g.name, subject: g.subject.name, teacher: g.teacher?.name ?? null, size: g._count.members, state: g.sheets[0]?.state ?? 'open', returnNote: g.sheets[0]?.returnNote ?? null })),
    };
  }),
  route('get', '/exams/:id/sheets/:groupId', { access: 'results.read' }, ({ actor, id }) =>
    db.$transaction(async (tx) => {
      const { exam, group, sheet } = await openSheet(tx, actor, id(), id('groupId'), 'results.read');
      const marks = await tx.mark.findMany({ where: { subjectId: group.subjectId, part: { examId: exam.id } } });
      const remarks = await tx.subjectRemark.findMany({ where: { subjectId: group.subjectId, examId: exam.id } });
      const mayEnter = (await tx.teachingGroup.count({ where: { AND: [{ id: group.id }, groupsFor(actor, 'marks.enter')] } })) > 0;
      const mayApprove = !sheet.enteredBy.includes(actor.id) && (await tx.teachingGroup.count({ where: { AND: [{ id: group.id }, groupsFor(actor, 'marks.approve')] } })) > 0;
      return {
        group: { id: group.id, name: group.name, subject: group.subject.name },
        state: sheet.state,
        returnNote: sheet.returnNote,
        canEdit: mayEnter && sheet.state === 'open' && exam.state === 'open',
        canApprove: mayApprove && sheet.state === 'submitted',
        parts: exam.parts.map((p) => ({ id: p.id, name: p.name, weight: p.weight, maxMark: p.maxMark })),
        students: group.members.map(({ student: s }) => ({
          id: s.id,
          name: s.name,
          admissionNo: s.admissionNo,
          remark: remarks.find((r) => r.studentId === s.id)?.text ?? '',
          marks: Object.fromEntries(marks.filter((m) => m.studentId === s.id).map((m) => [m.partId, { score: m.score === null ? null : Number(m.score), absence: m.absence }])),
        })),
      };
    }),
  ),
  /** Saves some or all of a sheet, so a slow connection loses at most the last row. */
  route('put', '/exams/:id/sheets/:groupId', { access: 'marks.enter', body: marksInput }, ({ actor, body, id }) =>
    db.$transaction(async (tx) => {
      const { exam, group, sheet } = await openSheet(tx, actor, id(), id('groupId'), 'marks.enter');
      mustBeOpen(exam);
      if (sheet.state !== 'open') throw new ApiError(409, 'sheet_closed');
      const members = new Map(group.members.map((m) => [m.studentId, m.student]));
      for (const { studentId, partId, score, absence } of body.marks) {
        const part = exam.parts.find((p) => p.id === partId);
        const student = members.get(studentId);
        if (!part || !student) throw new ApiError(404, 'not_found');
        if (score !== null && score > part.maxMark) throw new ApiError(400, 'mark_too_high', { student: student.name, max: part.maxMark });
        const key = { partId, studentId, subjectId: group.subjectId };
        if (score === null && absence === null) await tx.mark.deleteMany({ where: key });
        else await tx.mark.upsert({ where: { partId_studentId_subjectId: key }, create: { ...key, score, absence }, update: { score, absence } });
      }
      for (const { studentId, text } of body.remarks) {
        if (!members.has(studentId)) throw new ApiError(404, 'not_found');
        const key = { examId: exam.id, studentId, subjectId: group.subjectId };
        await tx.subjectRemark.upsert({ where: { examId_studentId_subjectId: key }, create: { ...key, text }, update: { text } });
      }
      await tx.markSheet.update({ where: { examId_groupId: { examId: exam.id, groupId: group.id } }, data: { enteredBy: [...new Set([...sheet.enteredBy, actor.id])] } });
      if (body.marks.length) await audit(tx, actor, 'marks_entered', 'group', group.id, { exam: exam.id, marks: body.marks });
    }, { timeout: 30_000 }),
  ),
  route('post', '/exams/:id/sheets/:groupId/submit', { access: 'marks.enter' }, ({ actor, id }) =>
    db.$transaction(async (tx) => {
      const { exam, group, sheet } = await openSheet(tx, actor, id(), id('groupId'), 'marks.enter');
      mustBeOpen(exam);
      if (sheet.state !== 'open') throw new ApiError(409, 'sheet_closed');
      const reports = await compute(tx, exam, { groups: { some: { groupId: group.id } } });
      const missing = missingMarks(reports).filter((m) => m.subject === group.subject.name);
      if (missing.length) throw new ApiError(409, 'marks_missing', missing);
      await tx.markSheet.update({ where: { examId_groupId: { examId: exam.id, groupId: group.id } }, data: { state: 'submitted', returnNote: null, enteredBy: [...new Set([...sheet.enteredBy, actor.id])] } });
      await audit(tx, actor, 'marks_submitted', 'group', group.id, { exam: exam.id });
    }),
  ),
  route('post', '/exams/:id/sheets/:groupId/decide', { access: 'marks.approve', body: z.object({ approve: z.boolean(), note: z.string().trim().max(300).default('') }).refine((d) => d.approve || d.note, 'Say what to correct') }, ({ actor, body, id }) =>
    db.$transaction(async (tx) => {
      const { exam, group, sheet } = await openSheet(tx, actor, id(), id('groupId'), 'marks.approve');
      mustBeOpen(exam);
      // The principal may reopen approved marks until the exam is published.
      if (sheet.state === 'open' || (sheet.state === 'approved' && body.approve)) throw new ApiError(409, 'changed');
      if (sheet.enteredBy.includes(actor.id)) throw new ApiError(403, 'own_marks');
      await tx.markSheet.update({ where: { examId_groupId: { examId: exam.id, groupId: group.id } }, data: body.approve ? { state: 'approved' } : { state: 'open', returnNote: body.note } });
      await audit(tx, actor, body.approve ? 'marks_approved' : 'marks_returned', 'group', group.id, { exam: exam.id, note: body.note });
    }),
  ),

  // Results
  route('get', '/exams/:id/results', { access: 'results.read', query: z.object({ classId: z.uuid().optional() }) }, async ({ actor, query, id }) => {
    const exam = await loadExam(db, id());
    const rows = await visible(actor, exam, query.classId ? { classes: { some: { classId: query.classId } } } : {});
    return rows.map(({ report, version }) => ({ ...report, version }));
  }),
  route('get', '/exams/:id/results.csv', { access: 'results.read', query: z.object({ classId: z.uuid().optional() }) }, async ({ actor, query, id, res }) => {
    const exam = await loadExam(db, id());
    const reports = (await visible(actor, exam, query.classId ? { classes: { some: { classId: query.classId } } } : {})).map((r) => r.report);
    const subjects = [...new Set(reports.flatMap((r) => r.subjects.map((s) => s.subject)))].sort();
    const cells = (r: Report, subject: string) => {
      const s = r.subjects.find((x) => x.subject === subject);
      if (!s) return [null, null];
      // A gap must never look like a zero, or like a subject the student doesn't take.
      return s.state === 'incomplete' ? ['Missing', null] : s.state === 'excused' ? ['Excused', null] : [s.percent, s.grade];
    };
    await sendCsv(res, actor, {
      name: `${exam.stream.name} term ${exam.term.number} ${exam.term.year.year} results${exam.state === 'published' ? '' : ' draft'}`,
      entity: 'exam',
      entityId: exam.id,
      rows: [
        ['Admission no.', 'Name', 'Class', ...subjects.flatMap((s) => [`${s} %`, `${s} grade`]), 'Average %', 'Overall'],
        ...reports.map((r) => [r.admissionNo, r.name, r.className, ...subjects.flatMap((s) => cells(r, s)), r.mean, (r.overall && 'label' in r.overall ? r.overall.label : r.meanGrade) ?? null]),
      ],
    });
  }),
  /** Each subject for the whole stream and for each class. Every student counts equally. */
  route('get', '/exams/:id/summary', { access: 'results.read' }, async ({ actor, id }) => {
    const exam = await loadExam(db, id());
    const reports = (await visible(actor, exam)).map((r) => r.report);
    const bands = (exam.scheme.bands as { label: string }[]).map((b) => b.label);
    const summarize = (rows: Report[]) => {
      const subjects = [...new Set(rows.flatMap((r) => r.subjects.map((s) => s.subject)))].sort();
      return {
        students: rows.length,
        ...stats(rows.flatMap((r) => r.mean ?? [])),
        subjects: subjects.map((subject) => {
          const results = rows.flatMap((r) => r.subjects.filter((s) => s.subject === subject));
          return { subject, ...stats(results.flatMap((s) => s.percent ?? [])), grades: bands.map((label) => ({ label, count: results.filter((s) => s.grade === label).length })) };
        }),
      };
    };
    const classes = [...new Map(reports.map((r) => [r.classId, r.className])).values()].sort();
    return { bands, stream: summarize(reports), classes: classes.map((name) => ({ name, ...summarize(reports.filter((r) => r.className === name)) })) };
  }),
  /** Everything a student has achieved since admission, one row a term. */
  route('get', '/students/:id/progress', { access: 'results.read' }, async ({ actor, id }) => {
    const student = await findStudent(actor, id(), 'results.read');
    const exams = await db.exam.findMany({ where: { state: 'published', reports: { some: { studentId: student.id } } }, include: examInclude });
    const terms = await db.term.findMany({ where: { startsOn: { lte: new Date() }, endsOn: { gte: student.admittedOn } }, include: { year: true }, orderBy: { startsOn: 'asc' } });
    const activities = await db.studentActivity.findMany({ where: { studentId: student.id }, include: { term: { include: { year: true } } } });
    const previous = await db.previousResult.findMany({ where: { studentId: student.id }, orderBy: [{ year: 'asc' }, { createdAt: 'asc' }] });
    const whole = scopes(actor, 'results.read').includes('school') || student.classes.some((c) => actor.classIds.includes(c.classId));
    const rows = await Promise.all(
      terms.map(async (t) => {
        const exam = exams.find((e) => e.termId === t.id);
        const mine = exam && (await visible(actor, exam, { id: student.id }))[0]?.report;
        const all = exam && whole ? (await published(db, { examId: exam.id })).flatMap((p) => p.report.mean ?? []) : [];
        return { termId: t.id, label: `T${t.number} ${t.year.year}`, className: mine?.className ?? null, mean: mine?.mean ?? null, grade: mine?.meanGrade ?? null, streamMean: mean(all), subjects: mine?.subjects.map((s) => ({ subject: s.subject, percent: s.percent, grade: s.grade })) ?? [] };
      }),
    );
    const running = cumulative(rows.map((r) => r.mean));
    return {
      whole,
      terms: rows.map((r, i) => ({ ...r, cumulative: running[i]! })),
      activities: whole ? activities.map((a) => ({ id: a.id, termId: a.termId, term: `T${a.term.number} ${a.term.year.year}`, name: a.name, role: a.role, achievement: a.achievement })) : [],
      previous: whole ? previous.map(({ studentId: _, createdAt: __, ...p }) => p) : [],
    };
  }),

  // Activities and comments
  route('post', '/students/:id/activities', { access: 'activity.write', body: activityInput, status: 201 }, async ({ actor, body, id }) => {
    const student = await findStudent(actor, id(), 'activity.write');
    if (!(await db.term.count({ where: { id: body.termId } }))) throw new ApiError(400, 'invalid_input');
    return db.$transaction(async (tx) => {
      const activity = await tx.studentActivity.create({ data: { ...body, studentId: student.id } });
      await audit(tx, actor, 'activity_added', 'student', student.id, body);
      return { id: activity.id };
    });
  }),
  route('delete', '/activities/:id', { access: 'activity.write' }, async ({ actor, id }) => {
    const activity = await db.studentActivity.findFirst({ where: { id: id(), student: studentsFor(actor, 'activity.write') } });
    if (!activity) throw new ApiError(404, 'not_found');
    await db.$transaction(async (tx) => {
      await tx.studentActivity.delete({ where: { id: activity.id } });
      await audit(tx, actor, 'activity_removed', 'student', activity.studentId, { name: activity.name });
    });
  }),
  route('post', '/students/:id/previous-results', { access: 'previous.write', body: previousResultInput, status: 201 }, async ({ actor, body, id }) => {
    const student = await findStudent(actor, id(), 'previous.write');
    if (body.year > Number(today().slice(0, 4))) throw new ApiError(400, 'invalid_input');
    return db.$transaction(async (tx) => {
      const added = await tx.previousResult.create({ data: { ...body, studentId: student.id, addedBy: actor.name } });
      await audit(tx, actor, 'previous_result_added', 'student', student.id, body);
      return { id: added.id };
    });
  }),
  route('delete', '/previous-results/:id', { access: 'previous.write' }, async ({ actor, id }) => {
    const found = await db.previousResult.findFirst({ where: { id: id(), student: studentsFor(actor, 'previous.write') } });
    if (!found) throw new ApiError(404, 'not_found');
    const { school, year, exam, result, subjects, proof } = found;
    await db.$transaction(async (tx) => {
      await tx.previousResult.delete({ where: { id: found.id } });
      await audit(tx, actor, 'previous_result_removed', 'student', found.studentId, { school, year, exam, result, subjects, proof });
    });
  }),
  route('get', '/exams/:id/comments', { access: ['comment.class', 'comment.principal'], query: z.object({ classId: z.uuid() }) }, async ({ actor, query, id }) => {
    const exam = await loadExam(db, id());
    const inClass = { classes: { some: { classId: query.classId, class: { streamId: exam.streamId } } } };
    const allowed = anyOf(studentsFor(actor, 'comment.class'), studentsFor(actor, 'comment.principal'));
    if (!(await db.schoolClass.count({ where: { id: query.classId, streamId: exam.streamId, ...(can(actor, 'comment.principal') ? {} : { AND: { id: { in: actor.classIds } } }) } }))) throw new ApiError(404, 'not_found');
    const [reports, comments] = await Promise.all([reportsOf(db, exam, { AND: [inClass, allowed] }), db.reportComment.findMany({ where: { examId: exam.id } })]);
    return reports.map(({ report: r }) => {
      const c = comments.find((x) => x.studentId === r.studentId);
      return { studentId: r.studentId, name: r.name, admissionNo: r.admissionNo, mean: r.mean, subjects: r.subjects.map((s) => ({ subject: s.subject, percent: s.percent, grade: s.grade })), activities: r.activities, text: c?.classText ?? '', ready: c?.ready ?? false, principal: c?.principal ?? '', returnNote: c?.returnNote ?? null };
    });
  }),
  route('put', '/exams/:id/comments/:studentId', { access: 'comment.class', body: classCommentInput }, async ({ actor, body, id }) => {
    const student = await findStudent(actor, id('studentId'), 'comment.class');
    await db.$transaction(async (tx) => {
      const exam = await loadExam(tx, id());
      mustBeOpen(exam);
      if (student.classes[0]?.class.streamId !== exam.streamId) throw new ApiError(404, 'not_found');
      const key = { examId: exam.id, studentId: student.id };
      const data = { classText: body.text, ready: body.ready, ...(body.ready && { returnNote: null }) };
      await tx.reportComment.upsert({ where: { examId_studentId: key }, create: { ...key, ...data }, update: data });
      await audit(tx, actor, 'comment_written', 'student', student.id, { exam: exam.id, ...body });
    });
  }),
  route('put', '/exams/:id/principal-comments/:studentId', { access: 'comment.principal', body: principalCommentInput }, async ({ actor, body, id }) => {
    const student = await findStudent(actor, id('studentId'), 'comment.principal');
    await db.$transaction(async (tx) => {
      const exam = await loadExam(tx, id());
      mustBeOpen(exam);
      const key = { examId: exam.id, studentId: student.id };
      const data = { principal: body.text, ...(body.returnNote && { returnNote: body.returnNote, ready: false }) };
      await tx.reportComment.upsert({ where: { examId_studentId: key }, create: { ...key, ...data }, update: data });
      await audit(tx, actor, 'principal_comment', 'student', student.id, { exam: exam.id, ...body });
    });
  }),

  // Publishing
  route('post', '/exams/:id/publish', { access: 'exam.publish' }, ({ actor, id }) =>
    db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM exams WHERE id = ${id()}::uuid FOR UPDATE`;
        const exam = await loadExam(tx, id());
        mustBeOpen(exam);
        const reports = await compute(tx, exam);
        const groups = await tx.teachingGroup.findMany({ where: { streamId: exam.streamId, members: { some: {} } }, include: { sheets: { where: { examId: exam.id } } }, orderBy: { name: 'asc' } });
        const comments = await tx.reportComment.findMany({ where: { examId: exam.id, ready: true } });
        const problems = {
          marks: missingMarks(reports),
          sheets: groups.filter((g) => g.sheets[0]?.state !== 'approved').map((g) => g.name),
          comments: reports.filter((r) => !comments.some((c) => c.studentId === r.studentId)).map((r) => ({ student: r.name, admissionNo: r.admissionNo })),
        };
        if (reports.length === 0 || problems.marks.length || problems.sheets.length || problems.comments.length) throw new ApiError(409, 'cannot_publish', problems);
        await tx.reportVersion.createMany({ data: reports.map((r) => ({ examId: exam.id, studentId: r.studentId, version: 1, data: r as unknown as Prisma.InputJsonValue })) });
        await tx.exam.update({ where: { id: exam.id }, data: { state: 'published', publishedAt: new Date() } });
        await audit(tx, actor, 'published', 'exam', exam.id, { reports: reports.length });
        return { reports: reports.length };
      },
      { timeout: 60_000 },
    ),
  ),
  /** Corrects one published mark. The old report card is kept as it was. */
  route('post', '/exams/:id/corrections', { access: 'marks.approve', body: correctionInput }, ({ actor, body, id }) =>
    db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM exams WHERE id = ${id()}::uuid FOR UPDATE`;
      const exam = await loadExam(tx, id());
      if (exam.state !== 'published') throw new ApiError(409, 'not_published');
      const { studentId, subjectId, partId, score, absence, reason } = body;
      const part = exam.parts.find((p) => p.id === partId);
      const group = await tx.teachingGroup.findFirst({ where: { AND: [{ streamId: exam.streamId, subjectId, members: { some: { studentId } } }, groupsFor(actor, 'marks.approve')] } });
      const last = (await published(tx, { examId: exam.id, studentId }))[0];
      if (!part || !group || !last) throw new ApiError(404, 'not_found');
      const sheet = await tx.markSheet.findUnique({ where: { examId_groupId: { examId: exam.id, groupId: group.id } } });
      if (sheet?.enteredBy.includes(actor.id)) throw new ApiError(403, 'own_marks');
      if (score === null && absence === null) throw new ApiError(400, 'invalid_input');
      if (score !== null && score > part.maxMark) throw new ApiError(400, 'mark_too_high', { student: last.report.name, max: part.maxMark });
      const key = { partId, studentId, subjectId };
      const before = await tx.mark.findUnique({ where: { partId_studentId_subjectId: key } });
      await tx.mark.upsert({ where: { partId_studentId_subjectId: key }, create: { ...key, score, absence }, update: { score, absence } });
      // Only the marks change: class, comments and activities stay as published.
      const fresh = (await compute(tx, exam, { id: studentId }))[0];
      if (!fresh) throw new ApiError(409, 'changed');
      const { subjects, mean: average, meanGrade, overall } = fresh;
      const data = { ...last.report, subjects, mean: average, meanGrade, overall };
      await tx.reportVersion.create({ data: { examId: exam.id, studentId, version: last.version + 1, data: data as unknown as Prisma.InputJsonValue, reason } });
      await audit(tx, actor, 'mark_corrected', 'student', studentId, { exam: exam.id, subjectId, before: { score: before?.score?.toString() ?? null, absence: before?.absence ?? null }, after: { score, absence }, reason });
      return { version: last.version + 1 };
    }),
  ),
  /**
   * Report cards for a class or one student, one A4 page each, ready for the class teacher to sign.
   * Before publishing they are marked as drafts.
   */
  route('get', '/exams/:id/report-cards', { access: 'report.print', query: z.object({ classId: z.uuid().optional(), studentId: z.uuid().optional() }).refine((q) => q.classId || q.studentId, 'Choose a class or a student') }, async ({ actor, query, id, res }) => {
    const exam = await loadExam(db, id());
    const only = { AND: [studentsFor(actor, 'report.print'), query.classId ? { classes: { some: { classId: query.classId } } } : {}, query.studentId ? { id: query.studentId } : {}] };
    const reports = await reportsOf(db, exam, only);
    if (reports.length === 0) throw new ApiError(404, 'not_found');
    const history = await published(db, { studentId: { in: reports.map((r) => r.report.studentId) }, exam: { term: { startsOn: { lt: exam.term.startsOn } } } });
    await audit(db, actor, 'report_cards_printed', 'exam', exam.id, { count: reports.length, draft: exam.state === 'open' });
    await sendReportCards(res, exam, reports, history.map((h) => h.report));
  }),
];

