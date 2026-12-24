import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { backUp, checkNewest, mustMatch, readKey, restore } from '../src/lib/backup.ts';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { db } from '../src/lib/db.ts';
import { buildSchool } from './helpers.ts';

const url = process.env.DATABASE_URL!;
const key = randomBytes(32);
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'school-backup-'));
});
afterEach(() => rm(dir, { recursive: true }));

it('writes an encrypted file that only its owner can read', async () => {
  await buildSchool();
  const { file } = await backUp({ url, dir, key });
  const bytes = await readFile(file);
  expect(bytes.subarray(0, 4).toString()).toBe('SMB1');
  // PGDMP opens every plain dump.
  expect(bytes.includes('PGDMP')).toBe(false);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
});

it('leaves nothing behind when it fails, and keeps the older backups', async () => {
  const old = 'school-2020-01-01T000000Z.dump.enc';
  await writeFile(join(dir, old), '');
  // Someone who can connect but may not read the tables.
  const outsider = new URL(url);
  outsider.username = `backup_outsider_${process.env.VITEST_POOL_ID}`;
  await db.$executeRawUnsafe(`DROP ROLE IF EXISTS ${outsider.username}`);
  await db.$executeRawUnsafe(`CREATE ROLE ${outsider.username} LOGIN PASSWORD '${outsider.password}'`);
  try {
    await expect(backUp({ url: outsider.href, dir, key })).rejects.toThrow('pg_dump failed');
  } finally {
    await db.$executeRawUnsafe(`DROP ROLE ${outsider.username}`);
  }
  expect(await readdir(dir)).toEqual([old]);
});

it('keeps 30 days and never touches other files', async () => {
  for (const f of ['school-2026-05-01T010000Z.dump.enc', 'school-2026-05-02T010000Z.dump.enc', 'school-2020-01-01.zip']) await writeFile(join(dir, f), '');
  const { removed } = await backUp({ url, dir, key, now: new Date('2026-06-01T00:30:00Z') });
  expect(removed).toBe(1);
  expect((await readdir(dir)).sort()).toEqual(['school-2020-01-01.zip', 'school-2026-05-02T010000Z.dump.enc', 'school-2026-06-01T003000Z.dump.enc']);
});

it('refuses a weak or missing key', () => {
  for (const bad of [undefined, '', 'secret']) expect(() => readKey(bad)).toThrow('BACKUP_KEY');
});

it('restores every row and rule into an empty database', async () => {
  await buildSchool();
  const { file } = await backUp({ url, dir, key });
  const name = `school_test_restore_${process.env.VITEST_POOL_ID}`;
  const target = new URL(url);
  target.pathname = `/${name}`;
  await db.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await db.$executeRawUnsafe(`CREATE DATABASE "${name}" TEMPLATE template0`);
  const copy = new PrismaClient({ adapter: new PrismaPg({ connectionString: target.href }) });
  try {
    await restore({ file, url: target.href, key });
    const tables = await db.$queryRaw<{ name: string }[]>`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`;
    expect(tables.length).toBeGreaterThan(20);
    for (const { name: table } of tables) {
      const rows = (client: PrismaClient) => client.$queryRawUnsafe(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS sum FROM "${table}" t`);
      expect([table, await rows(copy)]).toEqual([table, await rows(db)]);
    }
    // The audit log still can't be rewritten.
    await copy.auditLog.create({ data: { actor: 'test', action: 'a', entity: 'b' } });
    await expect(copy.auditLog.deleteMany()).rejects.toThrow();
    // A database with anything in it is never overwritten.
    await expect(restore({ file, url: target.href, key })).rejects.toThrow('not empty');
  } finally {
    await copy.$disconnect();
    await db.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  }
});

it('checks the newest backup, and notices a wrong key or one changed byte', async () => {
  await buildSchool();
  const { file } = await backUp({ url, dir, key });
  const check = (k = key) => checkNewest({ url, dir, key: k });
  expect(await check()).toMatchObject({ students: await db.student.count(), users: await db.user.count() });
  await expect(check(randomBytes(32))).rejects.toThrow('damaged');
  const bytes = await readFile(file);
  bytes[bytes.length >> 1]! ^= 1;
  await writeFile(file, bytes);
  await expect(check()).rejects.toThrow('damaged');
  expect(await db.$queryRaw`SELECT datname FROM pg_database WHERE datname LIKE 'school_restore_check_%'`).toEqual([]);
});

it('refuses programs newer than the server, naming what to install', () => {
  expect(() => mustMatch('pg_restore', 'pg_restore (PostgreSQL) 18.1', 16)).toThrow('Install postgresql-client-16');
  mustMatch('pg_restore', 'pg_restore (PostgreSQL) 16.16 (Ubuntu 16.16-0ubuntu0.24.04.1)', 16);
});
