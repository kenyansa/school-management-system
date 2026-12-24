import { bandFor, mean, overallGrade, subjectOutcome, type Absence, type GradedSubject, type Overall, type Scheme } from '@school/shared';
import type { GradingScheme, Prisma } from '../generated/prisma/client.ts';
import type { Tx } from '../lib/db.ts';
import { ApiError } from '../lib/errors.ts';
import { classLabel } from './school.ts';

export const toScheme = (s: GradingScheme) => ({ name: s.name, bands: s.bands, overall: s.overall, totals: s.totals, secondLanguageCounts: s.secondLanguageCounts }) as Scheme;

export interface SubjectResult {
  subjectId: string;
  subject: string;
  teacher: string | null;
  state: 'ok' | 'excused' | 'incomplete';
  percent: number | null;
  grade: string | null;
  points: number | null;
  remark: string;
}
/** A report card's contents. Stored as it is when published, so keep old fields readable. */
export interface Report {
  studentId: string;
  name: string;
  admissionNo: string;
  classId: string | null;
  className: string | null;
  classTeacher: string | null;
  year: number;
  term: number;
  scheme: { name: string; bands: Scheme['bands'] };
  subjects: SubjectResult[];
  mean: number | null;
  meanGrade: string | null;
  overall: Overall;
  activities: { name: string; role: string; achievement: string }[];
  classComment: string;
  principalComment: string;
}

export const examInclude = { parts: { orderBy: { position: 'asc' } }, scheme: true, stream: true, term: { include: { year: true } } } satisfies Prisma.ExamInclude;
export type FullExam = Prisma.ExamGetPayload<{ include: typeof examInclude }>;

export async function loadExam(tx: Tx, id: string): Promise<FullExam> {
  const exam = await tx.exam.findUnique({ where: { id }, include: examInclude });
  if (!exam) throw new ApiError(404, 'not_found');
  return exam;
}

/** Works out results from the marks as they are now. */
export async function compute(tx: Tx, exam: FullExam, only: Prisma.StudentWhereInput = {}): Promise<Report[]> {
  const students = await tx.student.findMany({
    where: { AND: [only, { groups: { some: { group: { streamId: exam.streamId } } }, status: { in: ['active', 'away', 'finished'] } }] },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    include: {
      classes: { where: { class: { streamId: exam.streamId } }, orderBy: { from: 'desc' }, take: 1, include: { class: { include: { stream: true, classTeacher: true } } } },
      groups: { where: { group: { streamId: exam.streamId } }, include: { group: { include: { subject: true, teacher: true } } } },
      marks: { where: { part: { examId: exam.id } } },
      remarks: { where: { examId: exam.id } },
      comments: { where: { examId: exam.id } },
      activities: { where: { termId: exam.termId }, orderBy: { name: 'asc' } },
    },
  });
  const scheme = toScheme(exam.scheme);
  return students.map((s) => {
    const graded: GradedSubject[] = [];
    const subjects = s.groups
      .map((m) => m.group)
      .sort((a, b) => a.subject.name.localeCompare(b.subject.name))
      .flatMap((g): SubjectResult[] => {
        const outcome = subjectOutcome(
          exam.parts.map((p) => {
            const mark = s.marks.find((m) => m.partId === p.id && m.subjectId === g.subjectId);
            return { weight: p.weight, max: p.maxMark, score: mark?.score ? Number(mark.score) : null, absence: (mark?.absence as Absence | null) ?? null };
          }),
        );
        if (outcome.state === 'not_taking') return [];
        const base = { subjectId: g.subjectId, subject: g.subject.name, teacher: g.teacher?.name ?? null, remark: s.remarks.find((r) => r.subjectId === g.subjectId)?.text ?? '' };
        if (outcome.state !== 'ok') return [{ ...base, state: outcome.state, percent: null, grade: null, points: null }];
        const band = bandFor(outcome.percent, scheme.bands);
        graded.push({ kind: g.subject.kind, percent: outcome.percent, points: band.points });
        return [{ ...base, state: 'ok', percent: outcome.percent, grade: band.label, points: band.points, remark: base.remark || band.meaning }];
      });
    const average = mean(graded.map((g) => g.percent));
    const klass = s.classes[0]?.class;
    return {
      studentId: s.id,
      name: s.name,
      admissionNo: s.admissionNo,
      classId: klass?.id ?? null,
      className: klass ? classLabel(klass) : null,
      classTeacher: klass?.classTeacher?.name ?? null,
      year: exam.term.year.year,
      term: exam.term.number,
      scheme: { name: scheme.name, bands: scheme.bands },
      subjects,
      mean: average,
      meanGrade: average === null || scheme.overall === 'none' ? null : bandFor(average, scheme.bands).label,
      overall: overallGrade(graded, scheme),
      activities: s.activities.map(({ name, role, achievement }) => ({ name, role, achievement })),
      classComment: s.comments[0]?.classText ?? '',
      principalComment: s.comments[0]?.principal ?? '',
    };
  });
}

export interface Published { report: Report; version: number; createdAt: Date }

/** The newest version of each published report card. */
export async function published(tx: Tx, where: Prisma.ReportVersionWhereInput): Promise<Published[]> {
  const rows = await tx.reportVersion.findMany({ where, orderBy: { version: 'desc' }, distinct: ['examId', 'studentId'] });
  return rows.map((r) => ({ report: r.data as unknown as Report, version: r.version, createdAt: r.createdAt })).sort((a, b) => a.report.name.localeCompare(b.report.name));
}

/** Published results never change with later edits, so they come from the stored copy. */
export async function reportsOf(tx: Tx, exam: FullExam, only: Prisma.StudentWhereInput = {}): Promise<Published[]> {
  if (exam.state === 'published') return published(tx, { examId: exam.id, student: only });
  return (await compute(tx, exam, only)).map((report) => ({ report, version: 0, createdAt: new Date() }));
}
