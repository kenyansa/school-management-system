import { mkdirSync, writeFileSync } from 'node:fs';
import { presets } from '@school/shared';
import { beforeEach, expect, it } from 'vitest';
import { db } from '../src/lib/db.ts';
import { timeline } from '../src/modules/report-card.ts';
import { API, buildSchool, type School } from './helpers.ts';

let s: School;
let exam: string;
let parts: string[];
beforeEach(async () => {
  s = await buildSchool();
  const schemeId = await s.post('/grading', presets[0]!);
  const term = await db.term.findFirstOrThrow({ where: { number: 1 } });
  exam = await s.post('/exams', { termId: term.id, streamId: s.grade10, schemeId, parts: [{ name: 'Mid-term', weight: 30, maxMark: 40 }, { name: 'End of term', weight: 70, maxMark: 100 }] });
  parts = (await db.examPart.findMany({ orderBy: { position: 'asc' } })).map((p) => p.id);
});

type Who = Pick<School['admin'], 'client'>;
const sheet = (group: string) => `${API}/exams/${exam}/sheets/${group}`;
const enter = (who: Who, group: string, rows: [string, number | null, number | null][]) =>
  who.client.put(sheet(group)).send({ marks: rows.flatMap(([studentId, mid, end]) => [{ studentId, partId: parts[0], score: mid, absence: mid === null ? 'excused' : null }, ...(end === null ? [] : [{ studentId, partId: parts[1], score: end, absence: null }])]) });
const submit = (who: Who, group: string) => who.client.post(`${sheet(group)}/submit`);
const decide = (who: Who, group: string, approve = true, note = '') => who.client.post(`${sheet(group)}/decide`).send({ approve, note });
const publish = () => s.principal.client.post(`${API}/exams/${exam}/publish`);
const comment = (who: Who, studentId: string, text = 'Works hard.', ready = true) => who.client.put(`${API}/exams/${exam}/comments/${studentId}`).send({ text, ready });
const cards = (who: Who, query: string) => who.client.get(`${API}/exams/${exam}/report-cards?${query}`).buffer(true).parse((res, done) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c)).on('end', () => done(null, Buffer.concat(chunks)));
});

async function ready() {
  await enter(s.achieng, s.eastEnglish, [[s.amina, 30, 64], [s.brian, null, 64]]).expect(204);
  await enter(s.achieng, s.westEnglish, [[s.chebet, 10, 40]]).expect(204);
  await enter(s.otieno, s.elective, [[s.amina, 36, 90], [s.chebet, 20, 50]]).expect(204);
  for (const [who, group] of [[s.achieng, s.eastEnglish], [s.achieng, s.westEnglish], [s.otieno, s.elective]] as const) {
    await submit(who, group).expect(204);
    await decide(s.principal, group).expect(204);
  }
  // West has no class teacher yet, so give it one.
  await s.admin.client.patch(`${API}/classes/${s.west}`).send({ classTeacherId: s.otieno.id }).expect(200);
}

it('G10: an empty mark stops submitting and publishing, and is named', async () => {
  await enter(s.achieng, s.eastEnglish, [[s.amina, 30, 64], [s.brian, 20, null]]).expect(204);
  expect((await submit(s.achieng, s.eastEnglish).expect(409)).body.details).toEqual([{ student: 'Brian', admissionNo: '1002', subject: 'English' }]);
  const { body } = await publish().expect(409);
  expect(body.details.marks).toContainEqual({ student: 'Brian', admissionNo: '1002', subject: 'English' });
});

it('refuses a mark above the maximum, and anyone who does not teach the group', async () => {
  expect((await enter(s.achieng, s.eastEnglish, [[s.amina, 41, 50]]).expect(400)).body.details).toEqual({ student: 'Amina', max: 40 });
  await enter(s.otieno, s.eastEnglish, [[s.amina, 30, 50]]).expect(404);
  await enter(s.achieng, s.eastEnglish, [[s.chebet, 30, 50]]).expect(404);
});

it('lets nobody approve marks they entered, and returns them with a reason', async () => {
  await enter(s.head, s.eastEnglish, [[s.amina, 30, 64], [s.brian, 20, 64]]).expect(204);
  await submit(s.achieng, s.eastEnglish).expect(204);
  await decide(s.achieng, s.eastEnglish).expect(403);
  expect((await decide(s.head, s.eastEnglish).expect(403)).body.error).toBe('own_marks');
  await decide(s.principal, s.eastEnglish, false).expect(400);
  await decide(s.principal, s.eastEnglish, false, 'Check Brian').expect(204);
  expect((await s.achieng.client.get(sheet(s.eastEnglish))).body).toMatchObject({ state: 'open', returnNote: 'Check Brian', canEdit: true });
});

it('shows the principal every mark sheet and comment, and a teacher only their own', async () => {
  const sheets = async (who: Who) => (await who.client.get(`${API}/exams/${exam}`).expect(200)).body.sheets.map((x: any) => x.groupId).sort();
  const all = [s.eastEnglish, s.westEnglish, s.elective].sort();
  expect(await sheets(s.principal)).toEqual(all);
  expect(await sheets(s.otieno)).toEqual([s.elective]);
  const { body } = await s.principal.client.get(`${API}/exams/${exam}/comments?classId=${s.east}`).expect(200);
  expect(body.map((r: any) => r.name)).toEqual(['Amina', 'Brian']);
});

it('M3, G1, G2, G9: publishes complete results and keeps them as they were', async () => {
  await ready();
  await comment(s.achieng, s.amina).expect(204);
  await comment(s.otieno, s.chebet).expect(204);
  expect((await publish().expect(409)).body.details).toEqual({ marks: [], sheets: [], comments: [{ student: 'Brian', admissionNo: '1002' }] });
  await comment(s.achieng, s.brian).expect(204);
  await publish().expect(200, { reports: 3 });
  await publish().expect(409);
  await comment(s.achieng, s.brian, 'Too late').expect(409);

  const results = async () => (await s.principal.client.get(`${API}/exams/${exam}/results`)).body;
  const english = (rows: any[], name: string) => rows.find((r) => r.name === name).subjects.find((x: any) => x.subject === 'English');
  const first = await results();
  expect(english(first, 'Amina')).toMatchObject({ grade: 'ME1', points: 6, percent: expect.closeTo(67.3) });
  expect(english(first, 'Brian')).toMatchObject({ percent: 64 });

  // New bands must not touch what was published.
  await s.post('/grading', { ...presets[1]!, name: presets[0]!.name });
  expect(english(await results(), 'Amina').grade).toBe('ME1');

  const fix = { studentId: s.amina, subjectId: s.english, partId: parts[1], score: 94, absence: null, reason: 'Page 3 was not added' };
  await s.achieng.client.post(`${API}/exams/${exam}/corrections`).send(fix).expect(403);
  await s.head.client.post(`${API}/exams/${exam}/corrections`).send(fix).expect(200, { version: 2 });
  expect((await results()).find((r: any) => r.name === 'Amina')).toMatchObject({ version: 2, classComment: 'Works hard.' });
  expect(await db.reportVersion.count({ where: { studentId: s.amina } })).toBe(2);
});

it('M1, M2: class teachers write and print for their own class only', async () => {
  await ready();
  const term = (await db.exam.findFirstOrThrow()).termId;
  await s.achieng.client.post(`${API}/students/${s.amina}/activities`).send({ termId: term, name: 'Drama club', role: 'Stage manager', achievement: 'County finals' }).expect(201);
  await s.achieng.client.post(`${API}/students/${s.chebet}/activities`).send({ termId: term, name: 'Chess' }).expect(404);
  await comment(s.achieng, s.chebet).expect(404);
  await s.achieng.client.get(`${API}/exams/${exam}/comments?classId=${s.west}`).expect(404);
  const { body } = await s.achieng.client.get(`${API}/exams/${exam}/comments?classId=${s.east}`).expect(200);
  expect(body[0]).toMatchObject({ name: 'Amina', activities: [{ name: 'Drama club' }], ready: false });

  await comment(s.achieng, s.amina, 'Amina reads widely and leads her group with patience. She should now practise longer essays, and ask for help early when a topic is not clear.');
  await comment(s.achieng, s.brian);
  await comment(s.otieno, s.chebet);
  const pages = (pdf: Buffer) => pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length;
  expect(pages((await cards(s.achieng, `classId=${s.east}`).expect(200)).body)).toBe(2); // drafts
  await publish().expect(200);
  const printed = await cards(s.achieng, `studentId=${s.amina}`).expect(200).expect('Content-Type', /pdf/);
  expect(pages(printed.body)).toBe(1);
  if (process.env.SAVE_PDF) {
    mkdirSync(process.env.SAVE_PDF, { recursive: true });
    writeFileSync(`${process.env.SAVE_PDF}/card.pdf`, printed.body);
  }
  await cards(s.achieng, `classId=${s.west}`).expect(404);
  await s.librarian.client.get(`${API}/exams/${exam}/report-cards?classId=${s.east}`).expect(403);
});

it('shows a subject teacher only their subject, and compares every student equally', async () => {
  await ready();
  const { body } = await s.otieno.client.get(`${API}/exams/${exam}/results?classId=${s.east}`).expect(200);
  expect(body).toHaveLength(1);
  expect(body[0]).toMatchObject({ name: 'Amina', mean: null, subjects: [{ subject: 'Business Studies' }] });
  const summary = (await s.principal.client.get(`${API}/exams/${exam}/summary`).expect(200)).body;
  const english = summary.stream.subjects.find((x: any) => x.subject === 'English');
  expect(english).toMatchObject({ count: 3, mean: expect.closeTo((67.3 + 64 + 35.5) / 3) });
  expect(summary.classes.map((c: any) => [c.name, c.students])).toEqual([['Grade 10 East', 2], ['Grade 10 West', 1]]);
});

it('shows a new class teacher every term since admission', async () => {
  await ready();
  for (const [who, id] of [[s.achieng, s.amina], [s.achieng, s.brian], [s.otieno, s.chebet]] as const) await comment(who, id);
  await publish().expect(200);
  const first = async (who: Who) => (await who.client.get(`${API}/students/${s.brian}/progress`)).body.terms?.[0];
  expect(await first(s.otieno)).toBeUndefined();
  await s.admin.client.post(`${API}/students/${s.brian}/class`).send({ classId: s.west, from: '2026-05-04' }).expect(204);
  expect(await first(s.otieno)).toMatchObject({ className: 'Grade 10 East', mean: 64, cumulative: 64 });
});

it('leaves a gap in the graph for a missing term', () => {
  expect(timeline([{ year: 2026, term: 3, mean: 58 }, { year: 2027, term: 2, mean: 66 }])).toEqual([
    { label: 'T3 26', value: 58 }, { label: 'T1 27', value: null }, { label: 'T2 27', value: 66 },
  ]);
});

it('shares comments the principal adds, and keeps a teacher\'s own private', async () => {
  await s.admin.client.patch(`${API}/classes/${s.west}`).send({ classTeacherId: s.otieno.id }).expect(200);
  const add = (who: Who, text: string, shared = false) => who.client.post(`${API}/saved-comments`).send({ text, kind: 'steady', shared });
  const list = async (who: Who) => (await who.client.get(`${API}/saved-comments`).expect(200)).body as { id: string; text: string; shared: boolean; canRemove: boolean }[];
  const school = (await add(s.principal, '{name} did well.', true).expect(201)).body.id;
  const own = (await add(s.achieng, 'Keep reading, {name}.').expect(201)).body.id;
  await add(s.achieng, 'For everyone', true).expect(403);
  expect((await add(s.achieng, '{name} did well.').expect(409)).body.error).toBe('comment_exists');

  expect(await list(s.achieng)).toMatchObject([{ id: school, shared: true, canRemove: false }, { id: own, shared: false, canRemove: true }]);
  expect((await list(s.otieno)).map((c) => c.id)).toEqual([school]);
  expect((await list(s.principal)).map((c) => c.id)).toEqual([school]);
  for (const [who, id] of [[s.achieng, school], [s.otieno, own], [s.principal, own]] as const) await who.client.delete(`${API}/saved-comments/${id}`).expect(404);
  await s.achieng.client.delete(`${API}/saved-comments/${own}`).expect(204);
  await s.principal.client.delete(`${API}/saved-comments/${school}`).expect(204);
  expect(await db.savedComment.count()).toBe(0);
  await s.finance.client.get(`${API}/saved-comments`).expect(403);
});

it('keeps results from a previous school as notes, apart from our own', async () => {
  const path = (student: string) => `${API}/students/${student}/previous-results`;
  const note = { school: 'Hillside School', year: 2025, exam: 'Term 3', result: '62%, B-', subjects: 'English 64%\nMathematics 58%', proof: 'Stamped report card' };
  const { id } = (await s.achieng.client.post(path(s.amina)).send(note).expect(201)).body;
  await s.principal.client.post(path(s.amina)).send({ ...note, year: '2024' }).expect(201);
  await s.achieng.client.post(path(s.chebet)).send(note).expect(404);
  await s.achieng.client.post(path(s.amina)).send({ ...note, proof: '' }).expect(400);
  await s.achieng.client.post(path(s.amina)).send({ ...note, year: 2099 }).expect(400);

  const progress = async (who: Who) => (await who.client.get(`${API}/students/${s.amina}/progress`).expect(200)).body;
  const seen = await progress(s.achieng);
  expect(seen.previous).toMatchObject([{ year: 2024, addedBy: 'Principal' }, { ...note, addedBy: 'Achieng' }]);
  expect(seen.terms.every((t: { mean: number | null; cumulative: number | null }) => t.mean === null && t.cumulative === null)).toBe(true);
  // A subject teacher sees only their own subject, so not these.
  expect((await progress(s.otieno)).previous).toEqual([]);

  await s.otieno.client.delete(`${API}/previous-results/${id}`).expect(403);
  await s.achieng.client.delete(`${API}/previous-results/${id}`).expect(204);
  expect((await progress(s.principal)).previous).toHaveLength(1);
  expect(await db.auditLog.findFirst({ where: { action: 'previous_result_removed' } })).toMatchObject({ entityId: s.amina, details: note });
});
