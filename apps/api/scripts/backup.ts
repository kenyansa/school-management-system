// npm run backup
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { backUp, readKey } from '../src/lib/backup.ts';

const dir = process.env.BACKUP_DIR || resolve(import.meta.dirname, '../../../var/backups');
try {
  const { file, removed } = await backUp({ url: process.env.DATABASE_URL!, dir, key: readKey(process.env.BACKUP_KEY) });
  console.log(`Saved ${file} (${Math.ceil((await stat(file)).size / 1024)} KB)${removed ? `. Removed ${removed} older than 30 days` : ''}`);
} catch (err) {
  console.error(`No backup was made: ${(err as Error).message}`);
  process.exit(1);
}
