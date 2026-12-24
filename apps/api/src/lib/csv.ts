import type { Response } from 'express';
import { toCsv } from '@school/shared';
import { audit } from './audit.ts';
import { db } from './db.ts';
import type { Actor } from './route.ts';

/** Sends rows as a spreadsheet file, and records who took the data out. */
export async function sendCsv(res: Response, actor: Actor, export_: { name: string; entity: string; entityId?: string; rows: (string | number | null)[][] }) {
  const { name, entity, entityId = null, rows } = export_;
  await audit(db, actor, 'exported', entity, entityId, { file: name, rows: rows.length - 1 });
  res.set('Content-Disposition', `attachment; filename="${name.replace(/[^\w-]+/g, '-')}.csv"`);
  res.set('Cache-Control', 'private, no-store');
  // The mark at the start makes Excel read names such as Ng'ang'a or Wanjirũ correctly.
  res.type('text/csv').send(`\uFEFF${toCsv(rows)}\r\n`);
}
