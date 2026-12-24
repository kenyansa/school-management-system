import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const versions = '/usr/lib/postgresql';
/** Where the newest installed PostgreSQL keeps its programs. Empty means they are on the PATH. */
const bin = existsSync(versions) ? join(versions, readdirSync(versions).sort((a, b) => Number(b) - Number(a))[0]!, 'bin') : '';
export const pgTool = (name: string) => join(bin, name);
