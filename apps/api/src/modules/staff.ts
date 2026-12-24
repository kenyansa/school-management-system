import { staffInput, updateStaffInput, type StaffMember } from '@school/shared';
import { z } from 'zod';
import { audit } from '../lib/audit.ts';
import { db, isUniqueError, type Tx } from '../lib/db.ts';
import { emailEnabled, sendEmail } from '../lib/email.ts';
import { ApiError } from '../lib/errors.ts';
import { route, type Actor } from '../lib/route.ts';
import { newPasswordLink } from './passwords.ts';

/**
 * Runs a change to accounts. Locking the working administrators makes two changes at once take
 * turns, and nobody can change themselves, so at least one administrator always remains.
 */
const asAdmin = <T>(actor: Actor, change: (tx: Tx) => Promise<T>) =>
  db.$transaction(async (tx) => {
    const admins = await tx.$queryRaw<{ id: string }[]>`
      SELECT id::text FROM users WHERE 'admin' = ANY(roles) AND disabled_at IS NULL ORDER BY id FOR UPDATE`;
    if (!admins.some((a) => a.id === actor.id)) throw new ApiError(401, 'not_logged_in');
    return change(tx);
  });

async function findOther(tx: Tx, actor: Actor, id: string) {
  const user = await tx.user.findUnique({ where: { id } });
  if (!user) throw new ApiError(404, 'not_found');
  if (user.id === actor.id) throw new ApiError(409, 'not_yourself');
  return user;
}

const emailInvitation = (user: { name: string; email: string }, link: string, from: string) =>
  sendEmail(user.email, 'Your invitation to the school system', `Hello ${user.name},\n\n${from} has invited you to the school management system.\nOpen this link to choose your password. It works once, within three days:\n\n${link}\n\nIf you weren't expecting this, ignore this email.`).catch((err: unknown) => {
    console.error('Invitation email failed:', err);
    throw new ApiError(502, 'email_not_sent');
  });

export const staffRoutes = [
  route('get', '/staff', { access: 'user.manage' }, async () => {
    const users = await db.user.findMany({
      orderBy: { name: 'asc' },
      include: { passwordLinks: { where: { kind: 'invite', expiresAt: { gt: new Date() } } } },
    });
    return users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      roles: u.roles,
      status: u.disabledAt ? 'off' : u.passwordHash ? 'active' : u.passwordLinks.length > 0 ? 'invited' : 'invite_expired',
    })) satisfies StaffMember[];
  }),
  route('post', '/staff', { access: 'user.manage', body: staffInput, status: 201 }, async ({ actor, body }) => {
    if (!emailEnabled) throw new ApiError(503, 'email_unavailable');
    const { user, link } = await asAdmin(actor, async (tx) => {
      const user = await tx.user.create({ data: body });
      await audit(tx, actor, 'invited', 'user', user.id, body);
      return { user, link: await newPasswordLink(tx, user.id, 'invite') };
    }).catch((err: unknown) => {
      throw isUniqueError(err) ? new ApiError(409, 'member_exists') : err;
    });
    await emailInvitation(user, link, actor.name);
    return { id: user.id };
  }),
  /** Sends a new link. The old one stops working. */
  route('post', '/staff/:id/invite', { access: 'user.manage' }, async ({ actor, id }) => {
    if (!emailEnabled) throw new ApiError(503, 'email_unavailable');
    const { user, link } = await asAdmin(actor, async (tx) => {
      const user = await findOther(tx, actor, id());
      if (user.passwordHash || user.disabledAt) throw new ApiError(409, 'changed');
      await tx.passwordLink.deleteMany({ where: { userId: user.id } });
      await audit(tx, actor, 'invited_again', 'user', user.id);
      return { user, link: await newPasswordLink(tx, user.id, 'invite') };
    });
    await emailInvitation(user, link, actor.name);
  }),
  route('patch', '/staff/:id', { access: 'user.manage', body: updateStaffInput }, async ({ actor, body: { active, ...data }, id }) => {
    await asAdmin(actor, async (tx) => {
      const user = await findOther(tx, actor, id());
      const disabledAt = active === undefined ? user.disabledAt : active ? null : (user.disabledAt ?? new Date());
      await tx.user.update({ where: { id: user.id }, data: { ...data, disabledAt } });
      // A changed role takes effect at once: signing in again also asks for a second factor if needed.
      if (disabledAt || data.roles) await tx.session.deleteMany({ where: { userId: user.id } });
      if (disabledAt) await tx.passwordLink.deleteMany({ where: { userId: user.id } });
      await audit(tx, actor, 'updated', 'user', user.id, { before: { roles: user.roles, active: !user.disabledAt }, after: { ...data, active: !disabledAt } });
    });
  }),
  route('get', '/audit', { access: 'audit.read', query: z.object({ entity: z.string().max(40).optional(), entityId: z.uuid().optional(), page: z.coerce.number().int().min(0).default(0) }) }, async ({ query: { page, ...where } }) =>
    db.auditLog.findMany({ where, orderBy: { at: 'desc' }, take: 50, skip: page * 50 }),
  ),
];
