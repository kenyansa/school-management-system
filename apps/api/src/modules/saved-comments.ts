import { savedCommentInput, type SavedComment } from '@school/shared';
import { audit } from '../lib/audit.ts';
import { db } from '../lib/db.ts';
import { ApiError } from '../lib/errors.ts';
import { can, route } from '../lib/route.ts';

const either = ['comment.class', 'comment.principal'] as const;

export const commentRoutes = [
  /** The school's comments and your own. Nobody sees another person's. */
  route('get', '/saved-comments', { access: [...either] }, async ({ actor }): Promise<SavedComment[]> => {
    const rows = await db.savedComment.findMany({ where: { OR: [{ ownerId: null }, { ownerId: actor.id }] }, orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] });
    return rows.map((c) => ({ id: c.id, text: c.text, kind: c.kind, shared: !c.ownerId, canRemove: c.ownerId === actor.id || can(actor, 'comment.principal') }));
  }),
  route('post', '/saved-comments', { access: [...either], body: savedCommentInput, status: 201 }, async ({ actor, body: { shared, ...body } }) => {
    if (shared && !can(actor, 'comment.principal')) throw new ApiError(403, 'not_allowed');
    if (await db.savedComment.count({ where: { text: body.text, OR: [{ ownerId: null }, { ownerId: actor.id }] } })) throw new ApiError(409, 'comment_exists');
    return db.$transaction(async (tx) => {
      const { id } = await tx.savedComment.create({ data: { ...body, ownerId: shared ? null : actor.id } });
      if (shared) await audit(tx, actor, 'created', 'saved_comment', id, body);
      return { id };
    });
  }),
  route('delete', '/saved-comments/:id', { access: [...either] }, async ({ actor, id }) => {
    await db.$transaction(async (tx) => {
      const mine = { id: id(), OR: [{ ownerId: actor.id }, ...(can(actor, 'comment.principal') ? [{ ownerId: null }] : [])] };
      const comment = await tx.savedComment.findFirst({ where: mine });
      if (!comment) throw new ApiError(404, 'not_found');
      await tx.savedComment.delete({ where: { id: comment.id } });
      if (!comment.ownerId) await audit(tx, actor, 'removed', 'saved_comment', comment.id, { text: comment.text });
    });
  }),
];
