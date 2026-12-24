import { beforeEach, expect, it } from 'vitest';
import { db, toDate, toDay, today } from '../src/lib/db.ts';
import { API, buildSchool, type School } from './helpers.ts';

let s: School;
beforeEach(async () => {
  s = await buildSchool();
});
const inDays = (n: number) => toDay(new Date(toDate(today()).getTime() + n * 86_400_000));
const name = (who: School['admin'], userId: string, from = today(), to = inDays(5), classId = s.east) => who.client.post(`${API}/stand-ins`).send({ classId, userId, from, to });
/** Brian takes no elective, so Mr Otieno only sees Brian while covering the class. */
const seesBrian = async (who: School['admin']) => (await who.client.get(`${API}/students/${s.brian}`)).status === 200;

it('gives the class to a stand-in for those days only, and leaves the class teacher in place', async () => {
  expect(await seesBrian(s.otieno)).toBe(false);
  const { id } = (await name(s.principal, s.otieno.id).expect(201)).body;
  expect(await seesBrian(s.otieno)).toBe(true);
  expect(await seesBrian(s.achieng)).toBe(true);
  expect((await s.otieno.client.get(`${API}/students/${s.dennis}`)).status).toBe(404);

  const move = (from: number, to: number) => db.standIn.update({ where: { id }, data: { from: toDate(inDays(from)), to: toDate(inDays(to)) } });
  await move(1, 3);
  expect(await seesBrian(s.otieno)).toBe(false);
  await move(-3, 0); // the last day still counts
  expect(await seesBrian(s.otieno)).toBe(true);
  await move(-3, -1);
  expect(await seesBrian(s.otieno)).toBe(false);
});

it('stops at once when ended early', async () => {
  const { id } = (await name(s.principal, s.otieno.id).expect(201)).body;
  await s.principal.client.post(`${API}/stand-ins/${id}/end`).expect(204);
  expect(await seesBrian(s.otieno)).toBe(false);
  await s.principal.client.post(`${API}/stand-ins/${id}/end`).expect(404);
  expect((await s.principal.client.get(`${API}/stand-ins`)).body).toMatchObject([{ class: 'Grade 10 East', classTeacher: 'Achieng', name: 'Otieno', state: 'ended' }]);
  // The days are free again.
  await name(s.principal, s.head.id).expect(201);
  expect((await db.auditLog.findMany({ where: { action: { startsWith: 'stand_in' } }, orderBy: { at: 'asc' } })).map((l) => l.action)).toEqual(['stand_in_named', 'stand_in_ended', 'stand_in_named']);
});

it('refuses overlaps, the class teacher, past days and anyone who is not in charge', async () => {
  const both = await Promise.all([name(s.principal, s.otieno.id), name(s.admin, s.head.id)]);
  expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  expect((await name(s.principal, s.head.id, inDays(5), inDays(9)).expect(409)).body.error).toBe('stand_in_overlaps');
  await name(s.principal, s.head.id, inDays(6), inDays(9)).expect(201);
  expect((await name(s.principal, s.achieng.id, inDays(20), inDays(21)).expect(409)).body.error).toBe('already_class_teacher');
  expect((await name(s.principal, s.otieno.id, inDays(-9), inDays(-8)).expect(409)).body.error).toBe('stand_in_over');
  await name(s.principal, s.otieno.id, inDays(20), inDays(19)).expect(400);
  await name(s.principal, s.otieno.id, inDays(20), inDays(300)).expect(400);
  await name(s.achieng, s.otieno.id, inDays(20), inDays(21)).expect(403);
});
