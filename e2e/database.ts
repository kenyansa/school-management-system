import { execFileSync } from 'node:child_process';
import { pgTool } from '../scripts/pg.ts';

export function pgEnv() {
  const u = new URL((process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL)!);
  return { PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: u.username, PGPASSWORD: u.password, PGDATABASE: u.pathname.slice(1) };
}

/** Prepares data a test needs. Everything it checks still goes through the browser. */
export const sql = (query: string) => execFileSync(pgTool('psql'), ['-v', 'ON_ERROR_STOP=1', '-qAtc', query], { env: { ...process.env, ...pgEnv() } }).toString().trim();
