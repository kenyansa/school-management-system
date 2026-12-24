import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const versions = '/usr/lib/postgresql';
const installed = existsSync(versions) ? readdirSync(versions).sort((a, b) => Number(b) - Number(a)) : [];
/** A PostgreSQL program, from the wanted version if it is installed, else the newest. With no such folder, from the PATH. */
export const pgTool = (name: string, major?: number) => {
  const version = installed.find((v) => Number(v) === major) ?? installed[0];
  return version ? join(versions, version, 'bin', name) : name;
};
