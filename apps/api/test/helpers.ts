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
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => t.name).join(', ')}`);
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
