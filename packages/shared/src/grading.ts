import { z } from 'zod';

const label = z.string().trim().min(1).max(12);
const whole = z.number().int().min(0);
export const bandInput = z.object({ label, meaning: z.string().trim().max(60).default(''), min: whole.max(100), max: whole.max(100), points: whole.max(100) });
export const totalInput = z.object({ label, min: whole, max: whole });
export type Band = z.infer<typeof bandInput>;
export type Total = z.infer<typeof totalInput>;

/**
 * `none` gives grades per subject only, as in CBC. `mean` grades the average of all subjects.
 * `best_seven` adds the points of Mathematics, the best language and the five best others.
 */
export const overallRules = ['none', 'mean', 'best_seven'] as const;
export type OverallRule = (typeof overallRules)[number];

/** Says what is wrong with a list of ranges, or null when every whole number is covered once. */
export function rangeProblem(ranges: { label: string; min: number; max: number }[], from: number, to: number | null): string | null {
  const sorted = [...ranges].sort((a, b) => a.min - b.min);
  if (new Set(sorted.map((r) => r.label.toLowerCase())).size !== sorted.length) return 'Two grades have the same name';
  let next = from;
  for (const r of sorted) {
    if (r.max < r.min) return `${r.label} ends before it starts`;
    if (r.min > next) return `Nothing covers ${next} to ${r.min - 1}`;
    if (r.min < next) return `${r.label} overlaps the grade below it`;
    next = r.max + 1;
  }
  return to !== null && next !== to + 1 ? `Nothing covers ${next} to ${to}` : null;
}

export const schemeInput = z
  .object({
    name: z.string().trim().min(1).max(60),
    bands: z.array(bandInput).min(2).max(20),
    overall: z.enum(overallRules),
    totals: z.array(totalInput).max(20).default([]),
    secondLanguageCounts: z.boolean().default(true),
  })
  .superRefine((s, ctx) => {
    const bands = rangeProblem(s.bands, 0, 100);
    if (bands) ctx.addIssue({ code: 'custom', path: ['bands'], message: bands });
    if (s.overall !== 'best_seven') return;
    const lowest = Math.min(...s.totals.map((t) => t.min));
    const totals = s.totals.length ? rangeProblem(s.totals, lowest, 7 * Math.max(...s.bands.map((b) => b.points))) : 'Add the totals for each overall grade';
    if (totals) ctx.addIssue({ code: 'custom', path: ['totals'], message: totals });
  });
export type Scheme = z.infer<typeof schemeInput>;

const cbc = (rows: [string, string, number, number, number][]): Band[] => rows.map(([l, meaning, min, max, points]) => ({ label: l, meaning, min, max, points }));

/** Starting points. A school copies one and changes it. */
export const presets: Scheme[] = [
  {
    name: 'CBC, eight levels',
    overall: 'none',
    totals: [],
    secondLanguageCounts: true,
    bands: cbc([
      ['EE1', 'Exceeding Expectations', 90, 100, 8],
      ['EE2', 'Exceeding Expectations', 75, 89, 7],
      ['ME1', 'Meeting Expectations', 58, 74, 6],
      ['ME2', 'Meeting Expectations', 41, 57, 5],
      ['AE1', 'Approaching Expectations', 31, 40, 4],
      ['AE2', 'Approaching Expectations', 21, 30, 3],
      ['BE1', 'Below Expectations', 11, 20, 2],
      ['BE2', 'Below Expectations', 0, 10, 1],
    ]),
  },
  {
    name: 'CBC, four levels',
    overall: 'none',
    totals: [],
    secondLanguageCounts: true,
    bands: cbc([
      ['EE', 'Exceeding Expectations', 75, 100, 4],
      ['ME', 'Meeting Expectations', 41, 74, 3],
      ['AE', 'Approaching Expectations', 21, 40, 2],
      ['BE', 'Below Expectations', 0, 20, 1],
    ]),
  },
  {
    name: 'Letters, A to E',
    overall: 'mean',
    totals: [],
    secondLanguageCounts: true,
    bands: cbc([
      ['A', 'Excellent', 80, 100, 5],
      ['B', 'Good', 65, 79, 4],
      ['C', 'Fair', 50, 64, 3],
      ['D', 'Weak', 35, 49, 2],
      ['E', 'Very weak', 0, 34, 1],
    ]),
  },
  {
    name: '8-4-4, twelve grades',
    overall: 'best_seven',
    secondLanguageCounts: true,
    bands: cbc([
      ['A', '', 80, 100, 12], ['A-', '', 75, 79, 11], ['B+', '', 70, 74, 10], ['B', '', 65, 69, 9], ['B-', '', 60, 64, 8], ['C+', '', 55, 59, 7],
      ['C', '', 50, 54, 6], ['C-', '', 45, 49, 5], ['D+', '', 40, 44, 4], ['D', '', 35, 39, 3], ['D-', '', 30, 34, 2], ['E', '', 0, 29, 1],
    ]),
    totals: (
      [['A', 81, 84], ['A-', 74, 80], ['B+', 67, 73], ['B', 60, 66], ['B-', 53, 59], ['C+', 46, 52], ['C', 39, 45], ['C-', 32, 38], ['D+', 25, 31], ['D', 18, 24], ['D-', 11, 17], ['E', 7, 10]] as const
    ).map(([l, min, max]) => ({ label: l, min, max })),
  },
];

/** To the nearest whole number, halves up. Tiny floating-point errors must not turn 74.5 into 74. */
export const roundPercent = (value: number) => Math.floor(Number(value.toFixed(6)) + 0.5);
export const oneDecimal = (value: number) => roundPercent(value * 10) / 10;

export const bandFor = (percent: number, bands: Band[]) => bands.find((b) => roundPercent(percent) >= b.min && roundPercent(percent) <= b.max)!;

export const absences = ['excused', 'unexcused', 'not_taking'] as const;
export type Absence = (typeof absences)[number];
export interface PartMark { weight: number; max: number; score: number | null; absence: Absence | null }
export type SubjectOutcome = { state: 'ok'; percent: number } | { state: 'excused' | 'not_taking' | 'incomplete' };

/** An empty mark is never a zero: it makes the subject incomplete. */
export function subjectOutcome(parts: PartMark[]): SubjectOutcome {
  if (parts.some((p) => p.absence === 'not_taking')) return { state: 'not_taking' };
  if (parts.length === 0 || parts.some((p) => p.score === null && p.absence === null)) return { state: 'incomplete' };
  const counted = parts.filter((p) => p.absence !== 'excused');
  const weight = counted.reduce((sum, p) => sum + p.weight, 0);
  if (weight === 0) return { state: 'excused' };
  const earned = counted.reduce((sum, p) => sum + ((p.score ?? 0) / p.max) * p.weight, 0);
  return { state: 'ok', percent: (earned / weight) * 100 };
}

export interface GradedSubject { kind: 'mathematics' | 'language' | 'other'; percent: number; points: number }
export type Overall = { label: string; points: number | null } | { reason: string } | null;

/** The overall grade, the reason there is none, or null when the scheme doesn't give one. */
export function overallGrade(subjects: GradedSubject[], scheme: Scheme): Overall {
  if (scheme.overall === 'none') return null;
  const average = mean(subjects.map((s) => s.percent));
  if (average === null) return { reason: 'No results' };
  if (scheme.overall === 'mean') return { label: bandFor(average, scheme.bands).label, points: null };

  const best = [...subjects].sort((a, b) => b.points - a.points);
  const maths = best.find((s) => s.kind === 'mathematics');
  const language = best.find((s) => s.kind === 'language');
  if (!maths) return { reason: 'No Mathematics result' };
  if (!language) return { reason: 'No language result' };
  const others = best.filter((s) => s !== maths && s !== language && (scheme.secondLanguageCounts || s.kind !== 'language')).slice(0, 5);
  if (others.length < 5) return { reason: 'Fewer than seven subjects count' };
  const points = maths.points + language.points + others.reduce((sum, s) => sum + s.points, 0);
  const total = scheme.totals.find((t) => points >= t.min && points <= t.max);
  return total ? { label: total.label, points } : { reason: `No grade covers ${points} points` };
}

export const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

/** The average of all terms so far, each counting equally. A missing term stays a gap. */
export function cumulative(terms: (number | null)[]) {
  const seen: number[] = [];
  return terms.map((t) => (t === null ? null : (seen.push(t), mean(seen))));
}

const part = z.object({ name: z.string().trim().min(1).max(40), weight: z.number().int().min(1).max(100), maxMark: z.number().int().min(1).max(500) });
export const examInput = z.object({
  termId: z.uuid(),
  streamId: z.uuid(),
  schemeId: z.uuid(),
  commentsDue: z.iso.date().nullish(),
  parts: z.array(part).min(1).max(6).refine((p) => p.reduce((sum, x) => sum + x.weight, 0) === 100, 'The weights must add up to 100'),
});
const entry = z
  .object({ studentId: z.uuid(), partId: z.uuid(), score: z.number().min(0).max(500).multipleOf(0.01).nullable(), absence: z.enum(absences).nullable() })
  .refine((e) => e.score === null || e.absence === null, 'Give a mark or a reason, not both');
export const marksInput = z.object({
  marks: z.array(entry).max(1500).default([]),
  remarks: z.array(z.object({ studentId: z.uuid(), text: z.string().trim().max(120) })).max(300).default([]),
});
export const correctionInput = z.object({ studentId: z.uuid(), subjectId: z.uuid(), partId: z.uuid(), score: entry.shape.score, absence: entry.shape.absence, reason: z.string().trim().min(3).max(300) });
export const classCommentInput = z.object({ text: z.string().trim().max(600), ready: z.boolean() }).refine((c) => c.text || !c.ready, 'Write a comment first');
export const commentKinds = ['doing_well', 'steady', 'improved', 'needs_support', 'activities'] as const;
export type CommentKind = (typeof commentKinds)[number];
export const savedCommentInput = z.object({ text: z.string().trim().min(3).max(600), kind: z.enum(commentKinds), shared: z.boolean().default(false) });
export interface SavedComment { id: string; text: string; kind: CommentKind; shared: boolean; canRemove: boolean }

/** Puts a student's first name where a saved comment says `{name}`. */
export const fillName = (text: string, student: string) => text.replace(/\{name\}/gi, () => student.trim().split(/\s+/)[0]!);
/** The reverse, so a comment written for one student never carries that name to another. */
export function hideName(text: string, student: string) {
  const escape = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Also as "Brian" when the register says "BRIAN". Not in any other case: Grace is a name, grace is a word.
  const forms = (n: string) => [n, n.charAt(0).toUpperCase() + n.slice(1).toLowerCase()].map(escape).join('|');
  const names = student.trim().split(/\s+/);
  const one = names.map(forms).join('|');
  return text.replace(new RegExp(`(?<![\\p{L}'])(?:${one})(?:\\s+(?:${one}))*(?!\\p{L})`, 'gu'), '{name}');
}
export const principalCommentInput = z.object({ text: z.string().trim().max(600), returnNote: z.string().trim().max(300).nullish() });
const short = z.string().trim().min(1).max(100);
export const previousResultInput = z.object({ school: short, year: z.coerce.number().int().min(2000).max(2100), exam: short, result: short, subjects: z.string().trim().max(1000).default(''), proof: short });
export const activityInput = z.object({ termId: z.uuid(), name: z.string().trim().min(1).max(60), role: z.string().trim().max(60).default(''), achievement: z.string().trim().max(120).default('') });
