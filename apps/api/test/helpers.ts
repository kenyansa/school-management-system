import request from 'supertest';
import type { Role } from '@school/shared';
import { createApp } from '../src/app.ts';
import { db } from '../src/lib/db.ts';
import { hashPassword } from '../src/lib/hash.ts';
import { hashToken, newToken } from '../src/lib/tokens.ts';

export const ORIGIN = 'http://localhost:5175';
export const PASSWORD = 'correct horse battery';
export const API = '/api/v1';

export async function resetDb() {
  const tables = await db.$queryRaw<{ name: string }[]>`
    SELECT quote_ident(tablename) AS name FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('_prisma_migrations', 'settings')`;
  // Deleting from nearly empty tables is much faster than TRUNCATE. Replica mode skips triggers and foreign keys.
  await db.$transaction([db.$executeRaw`SET LOCAL session_replication_role = replica`, ...tables.map((t) => db.$executeRawUnsafe(`DELETE FROM ${t.name}`))]);
}

export const anonymous = (app = createApp()) => request.agent(app).set('Origin', ORIGIN);

/** A signed-in client. It skips the login page, which auth.test.ts covers. */
export async function clientFor(userId: string, app = createApp()) {
  const token = newToken();
  await db.session.create({ data: { tokenHash: hashToken(token), userId, verified: true, expiresAt: new Date(Date.now() + 3_600_000) } });
  return request.agent(app).set('Origin', ORIGIN).set('Cookie', `school_session=${token}`);
}

let n = 0;
export async function addUser(name: string, roles: Role[] = [], withPassword = false) {
  const user = await db.user.create({
    data: { name, email: `${name.toLowerCase().replace(/\W/g, '.')}${++n}@example.com`, roles, passwordHash: withPassword ? await hashPassword(PASSWORD) : 'none' },
  });
  return { ...user, client: await clientFor(user.id) };
}

export const terms2026 = [
  { startsOn: '2026-01-05', endsOn: '2026-04-03' },
  { startsOn: '2026-04-27', endsOn: '2026-07-31' },
  { startsOn: '2026-08-24', endsOn: '2026-12-31' },
];
export const terms2027 = terms2026.map((t) => ({ startsOn: t.startsOn.replace('2026', '2027'), endsOn: t.endsOn.replace('2026', '2027') }));

/**
 * A small school, built through the API: Grade 10 East and West, and Form 4 East, with English for
 * every class (Ms Achieng) and Business Studies as a Grade 10 elective (Mr Otieno).
 */
export async function buildSchool() {
  await resetDb();
  const admin = await addUser('Admin', ['admin']);
  const principal = await addUser('Principal', ['principal']);
  const achieng = await addUser('Achieng');
  const otieno = await addUser('Otieno');
  const head = await addUser('Head');
  const librarian = await addUser('Librarian', ['librarian']);
  const finance = await addUser('Finance', ['finance']);
  const office = await addUser('Office', ['clearance']);
  const post = async (path: string, body: object): Promise<string> => (await admin.client.post(API + path).send(body).expect(201)).body.id;

  await post('/years', { year: 2026, terms: terms2026 });
  const languages = await post('/departments', { name: 'Languages', headId: head.id });
  const humanities = await post('/departments', { name: 'Humanities' });
  const english = await post('/subjects', { code: 'ENG', name: 'English', departmentId: languages, kind: 'language' });
  const business = await post('/subjects', { code: 'BST', name: 'Business Studies', departmentId: humanities });
  const grade10 = await post('/streams', { name: 'Grade 10', level: 10 });
  const form4 = await post('/streams', { name: 'Form 4', level: 12, final: true });
  const east = await post('/classes', { streamId: grade10, name: 'East', classTeacherId: achieng.id });
  const west = await post('/classes', { streamId: grade10, name: 'West' });
  const leavers = await post('/classes', { streamId: form4, name: 'East' });
  const eastEnglish = await post('/groups', { streamId: grade10, classId: east, subjectId: english, teacherId: achieng.id });
  const westEnglish = await post('/groups', { streamId: grade10, classId: west, subjectId: english, teacherId: achieng.id });
  const leaversEnglish = await post('/groups', { streamId: form4, classId: leavers, subjectId: english, teacherId: achieng.id });
  const elective = await post('/groups', { streamId: grade10, subjectId: business, teacherId: otieno.id, name: 'Grade 10 Business' });

  const student = (admissionNo: string, name: string, classId: string) =>
    post('/students', { admissionNo, name, sex: 'female', classId, admittedOn: '2026-01-05', guardians: [{ name: `Parent of ${name}`, phone: '0712345678', relationship: 'Mother' }] });
  const amina = await student('1001', 'Amina', east);
  const brian = await student('1002', 'Brian', east);
  const chebet = await student('1003', 'Chebet', west);
  const dennis = await student('0901', 'Dennis', leavers);
  await admin.client.put(`${API}/groups/${elective}/members`).send({ studentIds: [amina, chebet] }).expect(200);

  /** A textbook title for a subject, with numbered copies. */
  const textbook = async (subject: 'ENG' | 'BST', name: string, price: number | null, copies = 5) => {
    const title = await db.title.create({ data: { kind: 'textbook', name, price, subjectId: subject === 'ENG' ? english : business } });
    const numbers = Array.from({ length: copies }, (_, i) => `${subject}-${name.slice(0, 2).toUpperCase()}${i + 1}`);
    await db.copy.createMany({ data: numbers.map((number) => ({ titleId: title.id, number })) });
    return { id: title.id, numbers };
  };
  return {
    admin, principal, achieng, otieno, head, librarian, finance, office, post, textbook,
    languages, english, business, grade10, form4, east, west, leavers, eastEnglish, westEnglish, leaversEnglish, elective, amina, brian, chebet, dennis,
  };
}
export type School = Awaited<ReturnType<typeof buildSchool>>;
