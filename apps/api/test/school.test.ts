import { beforeEach, expect, it } from 'vitest';
import { db } from '../src/lib/db.ts';
import { API, buildSchool, terms2027, type School } from './helpers.ts';

let s: School;
beforeEach(async () => {
  s = await buildSchool();
});

it('shows each person only their own students', async () => {
  const names = async (who: { client: School['admin']['client'] }) => (await who.client.get(`${API}/students`).expect(200)).body.students.map((x: { name: string }) => x.name);
  expect(await names(s.admin)).toEqual(['Amina', 'Brian', 'Chebet', 'Dennis']);
  expect(await names(s.otieno)).toEqual(['Amina', 'Chebet']);
  expect(await names(s.head)).toHaveLength(4);
  await s.otieno.client.get(`${API}/students/${s.brian}`).expect(404);
  // A librarian recognises the student but doesn't see the family.
  const { body } = await s.librarian.client.get(`${API}/students/${s.brian}`).expect(200);
  expect(body).toMatchObject({ name: 'Brian', class: 'Grade 10 East' });
  expect(body).not.toHaveProperty('guardians');
});

it('imports everything or nothing, and names each bad row', async () => {
  const header = 'admission_no,name,sex,class,admitted_on,guardian_name,guardian_phone';
  const send = (rows: string[], save = true) => s.admin.client.post(`${API}/students/import`).send({ csv: [header, ...rows].join('\n'), save }).expect(200);
  const good = '2001,"Wanjiru, Faith",F,grade 10 west,2026-01-05,Mary,0722000000';
  const { body } = await send([good, '1001,Again,M,Grade 10 East,2026-01-05,,', '2003,Bad,M,Grade 9 East,5/1/2026,,']);
  expect(body.saved).toBe(0);
  expect(body.errors.map((e: { row: number }) => e.row)).toEqual([3, 4, 4]);
  expect(await db.student.count()).toBe(4);
  expect((await send([good], false)).body).toMatchObject({ saved: 0, errors: [] });
  expect((await send([good])).body).toMatchObject({ saved: 1 });
  // Joining a class joins its groups.
  expect(await db.groupMember.count({ where: { groupId: s.westEnglish } })).toBe(2);
});

it('moves a student between classes and keeps the history', async () => {
  await s.admin.client.post(`${API}/students/${s.brian}/class`).send({ classId: s.west, from: '2026-05-04' }).expect(204);
  const { body } = await s.admin.client.get(`${API}/students/${s.brian}`);
  expect(body.classes).toMatchObject([{ class: 'Grade 10 East', to: '2026-05-04' }, { class: 'Grade 10 West', to: null }]);
  expect(body.subjects).toMatchObject([{ groupId: s.westEnglish }]);
});

it('starts a new year: classes move up, one repeats, leavers finish', async () => {
  const body = { year: 2027, terms: terms2027, repeat: [s.brian] };
  const results = await Promise.all([1, 2].map(() => s.admin.client.post(`${API}/years/promote`).send(body)));
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);

  const student = async (id: string) => (await s.admin.client.get(`${API}/students/${id}`)).body;
  expect(await student(s.amina)).toMatchObject({ class: 'Grade 11 East', classes: [{ year: 2026, class: 'Grade 10 East' }, { year: 2027 }] });
  expect((await student(s.amina)).subjects).toMatchObject([{ name: 'Business Studies', teacher: 'Otieno' }, { name: 'English', teacher: 'Achieng' }]);
  expect(await student(s.brian)).toMatchObject({ class: 'Grade 10 East', status: 'active' });
  expect(await student(s.dennis)).toMatchObject({ class: 'Form 4 East', status: 'finished' });
  // Leavers still have to be cleared, so their teacher keeps them; last year's other groups end.
  await s.achieng.client.get(`${API}/students/${s.dennis}`).expect(200);
  await s.achieng.client.get(`${API}/students/${s.brian}`).expect(404);
});

it('finds the one student with an exact admission number', async () => {
  const s = await buildSchool();
  const names = async (query: string) => (await s.office.client.get(`${API}/students?${query}`).expect(200)).body.students.map((x: { name: string }) => x.name);
  expect(await names('q=100')).toEqual(['Amina', 'Brian', 'Chebet']);
  expect(await names('admissionNo=100')).toEqual([]);
  expect(await names('admissionNo=1002')).toEqual(['Brian']);
});
