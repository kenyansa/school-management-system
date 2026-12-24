// A private PostgreSQL for development, kept in var/pg on port 5452. Needs no root and no Docker.
// Usage: npm run db:up | npm run db:down
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PORT = '5452';
const root = resolve(import.meta.dirname, '..');
const data = join(root, 'var/pg');
const versions = '/usr/lib/postgresql';
const bin = existsSync(versions) ? join(versions, readdirSync(versions).sort((a, b) => Number(b) - Number(a))[0]!, 'bin') : '';
const run = (cmd: string, args: string[], env = {}) =>
  execFileSync(join(bin, cmd), args, { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, ...env } });
const isUp = () => {
  try {
    execFileSync(join(bin, 'pg_ctl'), ['-D', data, 'status'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

if (process.argv[2] === 'down') {
  if (isUp()) run('pg_ctl', ['-D', data, '-m', 'fast', 'stop']);
} else {
  if (!existsSync(data)) {
    mkdirSync(join(root, 'var'), { recursive: true });
    const password = join(root, 'var/pg-password');
    writeFileSync(password, 'school\n', { mode: 0o600 });
    run('initdb', ['-D', data, '-U', 'school', '--auth=scram-sha-256', `--pwfile=${password}`, '-E', 'UTF8', '--locale=C.UTF-8']);
    rmSync(password);
  }
  // Only this computer can connect, and the socket stays off.
  if (!isUp()) run('pg_ctl', ['-D', data, '-w', '-l', join(root, 'var/pg.log'), '-o', `-p ${PORT} -c listen_addresses=127.0.0.1 -c unix_socket_directories=`, 'start']);
  for (const name of ['school', 'school_test']) {
    try {
      execFileSync(join(bin, 'createdb'), ['-h', '127.0.0.1', '-p', PORT, '-U', 'school', name], {
        stdio: 'pipe',
        env: { ...process.env, PGPASSWORD: 'school' },
      });
    } catch (err) {
      if (!String((err as { stderr?: Buffer }).stderr).includes('already exists')) throw err;
    }
  }
  console.log(`PostgreSQL is ready on port ${PORT}`);
}
