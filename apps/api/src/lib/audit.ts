import type { Prisma } from '../generated/prisma/client.ts';
import type { Tx } from './db.ts';

/** Records a change. Call it in the same transaction as the change itself. */
export const audit = (tx: Tx, actor: { email: string } | null, action: string, entity: string, entityId: string | null, details?: Prisma.InputJsonValue) =>
  tx.auditLog.create({ data: { actor: actor?.email ?? 'system', action, entity, entityId, details } });
