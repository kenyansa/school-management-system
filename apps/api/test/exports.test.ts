import { parseCsv, presets } from '@school/shared';
import { beforeEach, expect, it } from 'vitest';
import { db, toDate } from '../src/lib/db.ts';
import { API, buildSchool, type School } from './helpers.ts';

let s: School;
beforeEach(async () => {
  s = await buildSchool();
});
type Who = Pick<School['admin'], 'client'>;
async function sheet(who: Who, path: string) {
  const res = await who.client.get(API + path).expect(200).expect('Content-Type', /text\/csv/).expect('Content-Disposition', /^attachment; filename="[\w-]+\.csv"$/);
  const [head, ...rows] = parseCsv(res.text);
  return rows.map((r) => Object.fromEntries(r.map((v, i) => [head![i], v])));
}

it('exports results without turning a gap into a zero, and only what the teacher may see', async () => {
  const schemeId = await s.post('/grading', presets[0]!);
  const term = await db.term.findFirstOrThrow({ where: { number: 1 } });
  const exam = await s.post('/exams', { termId: term.id, streamId: s.grade10, schemeId, parts: [{ name: 'Exam', weight: 100, maxMark: 100 }] });
  const part = await db.examPart.findFirstOrThrow();
  await db.mark.createMany({ data: [{ partId: part.id, studentId: s.amina, subjectId: s.english, score: 64 }, { partId: part.id, studentId: s.amina, subjectId: s.business, score: 0 }] });

  const all = await sheet(s.principal, `/exams/${exam}/results.csv`);
  expect(all).toHaveLength(3);
  expect(all[0]).toMatchObject({ 'Admission no.': '1001', Class: 'Grade 10 East', 'English %': '64', 'English grade': 'ME1', 'Business Studies %': '0', 'Average %': '32' });
  expect(all[1]).toMatchObject({ Name: 'Brian', 'English %': 'Missing', 'Business Studies %': '' });
  expect(await sheet(s.principal, `/exams/${exam}/results.csv?classId=${s.west}`)).toMatchObject([{ Name: 'Chebet' }]);
  // Mr Otieno teaches the elective only: no English, no averages.
  const his = await sheet(s.otieno, `/exams/${exam}/results.csv`);
  expect(his.map((r) => r.Name)).toEqual(['Amina', 'Chebet']);
  expect(Object.keys(his[0]!)).not.toContain('English %');
  expect(his[0]).toMatchObject({ 'Average %': '' });
  await s.librarian.client.get(`${API}/exams/${exam}/results.csv`).expect(403);
});

it('exports loans and debts, defuses formulas, and records each export', async () => {
  await db.student.update({ where: { id: s.amina }, data: { name: '=HYPERLINK("http://x","Amina")' } });
  const book = await s.textbook('ENG', 'Skills', 780);
  await s.achieng.client.post(`${API}/groups/${s.eastEnglish}/issue`).send({ titleId: book.id, items: [{ studentId: s.amina, copyNumber: book.numbers[0] }, { studentId: s.brian, copyNumber: book.numbers[1] }] }).expect(201);
  await db.loan.updateMany({ where: { studentId: s.brian }, data: { dueOn: toDate('2026-01-10') } });
  expect(await sheet(s.achieng, '/loans.csv')).toHaveLength(2);
  expect(await sheet(s.achieng, '/loans.csv?overdue=1')).toMatchObject([{ Name: 'Brian', Item: 'Skills', Due: '2026-01-10', Overdue: 'Yes' }]);
  expect(await sheet(s.otieno, '/loans.csv')).toEqual([]);

  const loan = await db.loan.findFirstOrThrow({ where: { studentId: s.amina } });
  await s.achieng.client.post(`${API}/loans/${loan.id}/lost`).send({ note: 'Lost' }).expect(200);
  await s.finance.client.post(`${API}/students/${s.amina}/agreements`).send({ reason: 'financial_difficulty', promiseOn: '2026-01-31', note: 'After harvest' });
  expect(await sheet(s.finance, '/debts.csv')).toMatchObject([{ Name: `'=HYPERLINK("http://x","Amina")`, 'Owes KES': '780', 'Agreed reason': 'financial difficulty', 'Will pay by': '2026-01-31' }]);
  await s.achieng.client.get(`${API}/debts.csv`).expect(403);
  const log = await db.auditLog.findMany({ where: { action: 'exported' }, orderBy: { at: 'asc' } });
  expect(log.map((l) => [l.entity, (l.details as { rows: number }).rows])).toEqual([['loan', 2], ['loan', 1], ['loan', 0], ['charge', 1]]);
});
