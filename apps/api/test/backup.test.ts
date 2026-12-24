import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { backUp, readKey } from '../src/lib/backup.ts';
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
  const missing = new URL(url);
  missing.pathname = '/school_test_missing';
  await expect(backUp({ url: missing.href, dir, key })).rejects.toThrow('pg_dump failed');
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
