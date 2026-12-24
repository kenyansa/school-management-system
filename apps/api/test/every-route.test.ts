import { randomUUID } from 'node:crypto';
import { beforeAll, expect, it } from 'vitest';
import { allRoutes, createApp } from '../src/app.ts';
import { addUser, anonymous, API, clientFor, resetDb } from './helpers.ts';

// Reads the list of routes itself, so a new route is checked here without anyone adding it.
const routes = allRoutes();
const app = createApp();
const address = (path: string) => API + path.replace(/:\w+/g, () => randomUUID());

let powerless: string;
beforeAll(async () => {
  await resetDb();
  powerless = (await addUser('Nobody')).id;
});

it('has only these public routes', () => {
  expect(routes.filter((r) => r.access === 'public').map((r) => r.path)).toEqual([
    '/health', '/auth/login', '/auth/forgot', '/auth/link', '/auth/password', '/mpesa/callback/:token',
  ]);
});

it('refuses every other route without a session', async () => {
  const visitor = anonymous(app);
  for (const r of routes.filter((r) => r.access !== 'public')) {
    expect([r.method, r.path, (await visitor[r.method](address(r.path)).send({})).status]).toEqual([r.method, r.path, 401]);
  }
});

it('refuses every protected route without the permission', async () => {
  const client = await clientFor(powerless, app);
  for (const r of routes.filter((r) => r.access !== 'public' && r.access !== 'password')) {
    expect([r.method, r.path, (await client[r.method](address(r.path)).send({})).status]).toEqual([r.method, r.path, 403]);
  }
});
