import { spawn } from 'node:child_process';
import { createCipheriv, randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pgTool } from '../../../../scripts/pg.ts';

// A backup file: this mark, a 12-byte nonce, the encrypted pg_dump, then a 16-byte tag that proves nothing changed.
const MARK = Buffer.from('SMB1');
const KEEP_DAYS = 30;
const NAME = /^school-(\d{4}-\d\d-\d\d)T(\d\d)(\d\d)(\d\d)Z\.dump\.enc$/;

export function readKey(value: string | undefined) {
  const key = Buffer.from(value ?? '', 'base64');
  if (key.length !== 32) throw new Error('BACKUP_KEY must be 32 random bytes. Make one with: openssl rand -base64 32');
  return key;
}

/** Connection settings go in the environment, so the password never shows in the list of running programs. */
export function pgEnv(url: string) {
  const u = new URL(url);
  const ssl = u.searchParams.get('sslmode');
  return { ...process.env, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1), ...(ssl && { PGSSLMODE: ssl }) };
}

export const finished = (child: ReturnType<typeof spawn>, name: string) =>
  new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${name} failed (exit code ${code})`))));
  });

const takenAt = (name: string) => {
  const m = NAME.exec(name);
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : null;
};

/** Backups in a folder, oldest first. Anything else in there is ignored. */
export const listBackups = async (dir: string) => (await readdir(dir)).filter((f) => takenAt(f) !== null).sort();

/** Saves one encrypted backup, then removes backups older than 30 days. */
export async function backUp({ url, dir, key, now = new Date() }: { url: string; dir: string; key: Buffer; now?: Date }) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const name = `school-${now.toISOString().slice(0, 19).replaceAll(':', '')}Z.dump.enc`;
  const part = join(dir, `${name}.part`);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  try {
    const dump = spawn(pgTool('pg_dump'), ['--format=custom', '--no-owner', '--no-privileges'], { env: pgEnv(url), stdio: ['ignore', 'pipe', 'inherit'] });
    await Promise.all([
      finished(dump, 'pg_dump'),
      pipeline(
        dump.stdout,
        async function* (source) {
          yield MARK;
          yield nonce;
          for await (const chunk of source) yield cipher.update(chunk as Buffer);
          yield cipher.final();
          yield cipher.getAuthTag();
        },
        createWriteStream(part, { mode: 0o600, flush: true }),
      ),
    ]);
    // Only a finished backup gets its real name.
    await rename(part, join(dir, name));
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
  const old = (await listBackups(dir)).filter((f) => f !== name && takenAt(f)! < now.getTime() - KEEP_DAYS * 86_400_000);
  for (const f of old) await rm(join(dir, f));
  return { file: join(dir, name), removed: old.length };
}
