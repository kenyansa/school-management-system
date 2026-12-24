// npm run restore -- <file>       puts a backup into the empty database in DATABASE_URL
// npm run backup:check            proves the newest backup can be restored
import { resolve } from 'node:path';
import { checkNewest, readKey, restore } from '../src/lib/backup.ts';

const file = process.argv[2];
const url = process.env.DATABASE_URL!;
const dir = process.env.BACKUP_DIR || resolve(import.meta.dirname, '../../../var/backups');
try {
  if (!file) throw new Error('Give the backup file: npm run restore -- <file>');
  const key = readKey(process.env.BACKUP_KEY);
  if (file === '--check') {
    const r = await checkNewest({ url, dir, key });
    console.log(`${r.name} restores correctly: ${r.students} students, ${r.users} users, ${r.loans} loans, ${r.marks} marks`);
    if (Date.now() - r.takenAt.getTime() > 36 * 3_600_000) throw new Error(`the newest backup is from ${r.takenAt.toISOString()}, more than a day old`);
  } else {
    // npm runs this inside apps/api, so read a relative path from where the command was typed.
    await restore({ file: resolve(process.env.INIT_CWD ?? '.', file), url, key });
    console.log('Restored. Now run: npm run db:migrate');
  }
} catch (err) {
  console.error(`Failed: ${(err as Error).message}`);
  process.exit(1);
}
