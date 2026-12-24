import { expect, it } from 'vitest';
import { bandFor, cumulative, fillName, hideName, mean, overallGrade, presets, roundPercent, schemeInput, subjectOutcome, type GradedSubject, type PartMark } from './grading.ts';

const [cbc8, , letters, kcse] = presets as [typeof presets[0], typeof presets[0], typeof presets[0], typeof presets[0]];
const p = (weight: number, max: number, score: number | null, absence: PartMark['absence'] = null): PartMark => ({ weight, max, score, absence });

it.each(presets)('preset "$name" is valid', (s) => expect(schemeInput.safeParse(s).error).toBeUndefined());

it('G1 and G2: weighs parts, and shares the weight of an excused one', () => {
  const both = subjectOutcome([p(30, 40, 30), p(70, 100, 64)]);
  expect(both).toEqual({ state: 'ok', percent: expect.closeTo(67.3) });
  expect(bandFor(67.3, cbc8.bands)).toMatchObject({ label: 'ME1', points: 6 });
  expect(bandFor(67.3, kcse.bands)).toMatchObject({ label: 'B', points: 9 });
  expect(subjectOutcome([p(30, 40, null, 'excused'), p(70, 100, 64)])).toEqual({ state: 'ok', percent: 64 });
  expect(bandFor(64, kcse.bands).label).toBe('B-');
});

it('never counts an empty mark as zero', () => {
  expect(subjectOutcome([p(30, 40, null), p(70, 100, 64)])).toEqual({ state: 'incomplete' });
  expect(subjectOutcome([p(30, 40, null, 'unexcused'), p(70, 100, 100)])).toEqual({ state: 'ok', percent: 70 });
  expect(subjectOutcome([p(100, 40, null, 'excused')])).toEqual({ state: 'excused' });
  expect(subjectOutcome([p(100, 40, null, 'not_taking')])).toEqual({ state: 'not_taking' });
});

const s = (kind: GradedSubject['kind'], points: number): GradedSubject => ({ kind, points, percent: 60 });
const student = [s('mathematics', 7), s('language', 10), s('language', 9), s('other', 11), s('other', 9), s('other', 8), s('other', 6), s('other', 5)];
it('G3: counts Mathematics, the best language and the five best others', () => {
  expect(overallGrade(student, kcse)).toEqual({ label: 'B', points: 60 });
  expect(overallGrade(student, { ...kcse, secondLanguageCounts: false })).toEqual({ label: 'B-', points: 56 });
});
it('G4: gives no overall grade for six subjects, or in a scheme without one', () => {
  expect(overallGrade(student.slice(0, 6), kcse)).toEqual({ reason: 'Fewer than seven subjects count' });
  expect(overallGrade(student, cbc8)).toBeNull();
  expect(overallGrade(student, letters)).toEqual({ label: 'C', points: null });
});
it('G5: averages students, not classes', () => {
  expect(mean([...Array(40).fill(60), ...Array(20).fill(66)])).toBe(62);
});
it('G6 and G7: averages terms so far and leaves a gap', () => {
  expect(cumulative([58, 62, 66])).toEqual([58, 60, 62]);
  expect(cumulative([58, null, 66])).toEqual([58, null, 62]);
});
it('G8: rounds halves up', () => {
  expect(bandFor(74.5, cbc8.bands).label).toBe('EE2');
  expect(roundPercent(0.285 * 100)).toBe(29);
});

it('refuses gaps, overlaps and repeated names', () => {
  const bands = [{ label: 'Pass', meaning: '', min: 50, max: 100, points: 1 }, { label: 'Fail', meaning: '', min: 0, max: 48, points: 0 }];
  const problem = (b: object[]) => schemeInput.safeParse({ name: 'X', overall: 'none', bands: b }).error?.issues[0]?.message;
  expect(problem(bands)).toBe('Nothing covers 49 to 49');
  expect(problem([bands[0]!, { ...bands[1], max: 50 }])).toBe('Pass overlaps the grade below it');
  expect(problem([bands[0]!, { ...bands[1], label: 'pass', max: 49 }])).toBe('Two grades have the same name');
});

it('swaps the name in a saved comment, and never carries one student\'s name to another', () => {
  expect(fillName("{name} did well. {Name}'s work is neat.", 'Brian Koech')).toBe("Brian did well. Brian's work is neat.");
  expect(fillName('{name} did well.', '$& Koech')).toBe('$& did well.');
  expect(hideName("Brian Koech did well. Brian's maths is strong.", 'Brian Koech')).toBe("{name} did well. {name}'s maths is strong.");
  expect(hideName('Brian, keep going.', 'BRIAN KOECH')).toBe('{name}, keep going.');
  expect(hideName('Grace works with grace. Gracefully done.', 'Grace Achieng')).toBe('{name} works with grace. Gracefully done.');
  expect(hideName("Ng'ang'a and Wanjirũ led.", "Wanjirũ Ng'ang'a")).toBe('{name} and {name} led.');
});
