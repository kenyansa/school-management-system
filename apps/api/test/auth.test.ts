import { beforeEach, expect, it } from 'vitest';
import { db } from '../src/lib/db.ts';
import { testMail } from '../src/lib/email.ts';
import { codeFor, stepAt } from '../src/lib/totp.ts';
import { addUser, anonymous, API, PASSWORD, resetDb } from './helpers.ts';

beforeEach(async () => {
  await resetDb();
  testMail.length = 0;
});

it('asks an administrator to set up a second factor before anything else', async () => {
  const { email } = await addUser('Admin', ['admin'], true);
  const agent = anonymous();
  await agent.post(`${API}/auth/login`).send({ email, password: 'wrong password' }).expect(401);
  await agent.post(`${API}/auth/login`).send({ email, password: PASSWORD }).expect(204);
  expect((await agent.get(`${API}/auth/me`)).body.next).toBe('set_up_2fa');
  await agent.get(`${API}/staff`).expect(401);

  const { body } = await agent.post(`${API}/auth/2fa/setup`).expect(200);
  const step = stepAt(Date.now());
  const enabled = await agent.post(`${API}/auth/2fa/enable`).send({ code: codeFor(body.secret, step) }).expect(200);
  await agent.get(`${API}/staff`).expect(200);

  // A code works once, and so does a recovery code.
  const second = anonymous();
  await second.post(`${API}/auth/login`).send({ email, password: PASSWORD });
  await second.post(`${API}/auth/2fa/verify`).send({ code: codeFor(body.secret, step) }).expect(400);
  await second.post(`${API}/auth/2fa/verify`).send({ code: enabled.body.codes[0] }).expect(204);
  expect((await second.get(`${API}/auth/me`)).body.next).toBeNull();
  await second.post(`${API}/auth/2fa/verify`).send({ code: enabled.body.codes[0] }).expect(400);
});

it('invites a colleague, who can then sign in and sees only their own work', async () => {
  const admin = await addUser('Admin', ['admin']);
  await admin.client.post(`${API}/staff`).send({ name: 'Achieng', email: 'Achieng@Example.com', roles: [] }).expect(201);
  await admin.client.post(`${API}/staff`).send({ name: 'Again', email: 'achieng@example.com', roles: [] }).expect(409);
  const token = testMail[0]!.body.match(/#(\S+)/)![1]!;

  const agent = anonymous();
  await agent.post(`${API}/auth/password`).send({ token, password: 'short' }).expect(400);
  await agent.post(`${API}/auth/password`).send({ token, password: PASSWORD }).expect(204);
  await agent.post(`${API}/auth/password`).send({ token, password: PASSWORD }).expect(410);
  await agent.post(`${API}/auth/login`).send({ email: 'achieng@example.com', password: PASSWORD }).expect(204);
  expect((await agent.get(`${API}/auth/me`)).body).toMatchObject({ next: null, permissions: [] });
  await agent.get(`${API}/staff`).expect(403);
});

it('ends access at once when an account is turned off, but never your own', async () => {
  const admin = await addUser('Admin', ['admin']);
  const other = await addUser('Finance', ['finance']);
  await admin.client.patch(`${API}/staff/${admin.id}`).send({ active: false }).expect(409);
  await admin.client.patch(`${API}/staff/${other.id}`).send({ active: false }).expect(204);
  await other.client.get(`${API}/auth/me`).expect(401);
});

it('refuses changes from another site, and changes to the audit log', async () => {
  const admin = await addUser('Admin', ['admin']);
  await admin.client.post(`${API}/staff`).set('Origin', 'https://evil.example').send({}).expect(403);
  await db.auditLog.create({ data: { actor: 'a', action: 'b', entity: 'c' } });
  await expect(db.auditLog.deleteMany()).rejects.toThrow(/audit log/);
  await expect(db.auditLog.updateMany({ data: { actor: 'x' } })).rejects.toThrow(/audit log/);
});
