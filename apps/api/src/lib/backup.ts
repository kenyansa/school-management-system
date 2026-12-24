import { execFileSync, spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.ts';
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

const connect = (url: string) => new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

/** What a newer pg_dump or pg_restore writes can be unreadable to an older server, so the versions must match. */
export function mustMatch(tool: string, version: string, server: number) {
  const major = Number(/\d+/.exec(version)?.[0]);
  if (major > server) throw new Error(`${tool} is version ${major} but the database is version ${server}. Install postgresql-client-${server}`);
}
async function toolFor(db: PrismaClient, name: 'pg_dump' | 'pg_restore') {
  const [row] = await db.$queryRaw<{ major: number }[]>`SELECT current_setting('server_version_num')::int / 10000 AS major`;
  const path = pgTool(name, row!.major);
  mustMatch(name, execFileSync(path, ['--version']).toString(), row!.major);
  return path;
}

const takenAt = (name: string) => {
  const m = NAME.exec(name);
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : null;
};

/** Backups in a folder, oldest first. Anything else in there is ignored. */
export const listBackups = async (dir: string) => (await readdir(dir)).filter((f) => takenAt(f) !== null).sort();

/** Saves one encrypted backup, then removes backups older than 30 days. */
export async function backUp({ url, dir, key, now = new Date() }: { url: string; dir: string; key: Buffer; now?: Date }) {
  const db = connect(url);
  const tool = await toolFor(db, 'pg_dump').finally(() => db.$disconnect());
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const name = `school-${now.toISOString().slice(0, 19).replaceAll(':', '')}Z.dump.enc`;
  const part = join(dir, `${name}.part`);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  try {
    const dump = spawn(tool, ['--format=custom', '--no-owner', '--no-privileges'], { env: pgEnv(url), stdio: ['ignore', 'pipe', 'inherit'] });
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

/** Decrypts to `target`. Throws unless the key is right and every byte is as it was saved. */
async function decrypt(file: string, key: Buffer, target: string) {
  const handle = await open(file);
  const { size } = await handle.stat();
  const head = Buffer.alloc(16);
  const tag = Buffer.alloc(16);
  await handle.read(head, 0, 16, 0);
  await handle.read(tag, 0, 16, Math.max(0, size - 16));
  await handle.close();
  if (size < 33 || !head.subarray(0, 4).equals(MARK)) throw new Error('This is not a backup file');
  const decipher = createDecipheriv('aes-256-gcm', key, head.subarray(4)).setAuthTag(tag);
  await pipeline(createReadStream(file, { start: 16, end: size - 17 }), decipher, createWriteStream(target, { mode: 0o600 })).catch(() => {
    throw new Error('The backup is damaged, or BACKUP_KEY is not the key it was made with');
  });
}

/** Puts a backup into an empty database. It restores everything or nothing. */
export async function restore({ file, url, key }: { file: string; url: string; key: Buffer }) {
  const db = connect(url);
  let tool: string;
  try {
    const [found] = await db.$queryRaw<{ tables: number }[]>`SELECT count(*)::int AS tables FROM pg_tables WHERE schemaname = 'public'`;
    if (found!.tables) throw new Error('That database is not empty. Restore into a new one');
    tool = await toolFor(db, 'pg_restore');
  } finally {
    await db.$disconnect();
  }
  const dir = await mkdtemp(join(tmpdir(), 'school-restore-'));
  try {
    const plain = join(dir, 'plain.dump');
    await decrypt(file, key, plain);
    const env = pgEnv(url);
    await finished(spawn(tool, ['--single-transaction', '--exit-on-error', '--no-owner', '--no-privileges', `--dbname=${env.PGDATABASE}`, plain], { env, stdio: ['ignore', 'ignore', 'inherit'] }), 'pg_restore');
  } finally {
    await rm(dir, { recursive: true });
  }
}

/** Proves the newest backup can be restored, using a temporary database that is dropped afterwards. */
export async function checkNewest({ url, dir, key }: { url: string; dir: string; key: Buffer }) {
  const name = (await listBackups(dir)).at(-1);
  if (!name) throw new Error(`There are no backups in ${dir}`);
  const scratch = `school_restore_check_${randomBytes(6).toString('hex')}`;
  const target = new URL(url);
  target.pathname = `/${scratch}`;
  const server = connect(url);
  try {
    await server.$executeRawUnsafe(`CREATE DATABASE "${scratch}" TEMPLATE template0`);
    try {
      await restore({ file: join(dir, name), url: target.href, key });
      const copy = connect(target.href);
      try {
        const [students, users, loans, marks] = [await copy.student.count(), await copy.user.count(), await copy.loan.count(), await copy.mark.count()];
        // A school always has an administrator, so an empty copy means the backup is useless.
        if (!users) throw new Error(`${name} has no user accounts in it`);
        return { name, takenAt: new Date(takenAt(name)!), students, users, loans, marks };
      } finally {
        await copy.$disconnect();
      }
    } finally {
      await server.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${scratch}" WITH (FORCE)`);
    }
  } finally {
    await server.$disconnect();
  }
}
