// Starts the API on a new sample school with three students a class.
import { execFileSync, spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { pgTool } from '../scripts/pg.ts';
import { pgEnv } from './database.ts';

const env = pgEnv();
const name = env.PGDATABASE;
if (!name.endsWith('_test_browser')) throw new Error('Refusing to empty a database that is not for tests');
const cwd = resolve(import.meta.dirname, '../apps/api');
const run = (command: string, args: string[], extra = {}) => execFileSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, ...extra } });
run(pgTool('dropdb'), ['--if-exists', '--force', name], { ...env, PGDATABASE: 'postgres' });
run(pgTool('createdb'), [name], { ...env, PGDATABASE: 'postgres' });
run('npx', ['prisma', 'migrate', 'deploy']);
run('npx', ['tsx', 'scripts/sample.ts', '3']);
const api = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], { cwd, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => api.kill(signal));
api.on('exit', (code) => process.exit(code ?? 0));
