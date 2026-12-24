import { forgotPasswordInput, passwordLinkInput, setPasswordInput, type PasswordLinkView } from '@school/shared';
import type { LinkKind } from '../generated/prisma/client.ts';
import { audit } from '../lib/audit.ts';
import { config } from '../lib/config.ts';
import { db, type Tx } from '../lib/db.ts';
import { emailEnabled, sendEmail } from '../lib/email.ts';
import { ApiError } from '../lib/errors.ts';
import { hashPassword } from '../lib/hash.ts';
import { limitTo } from '../lib/rate-limit.ts';
import { route } from '../lib/route.ts';
import { hashToken, newToken } from '../lib/tokens.ts';

const HOUR = 60 * 60 * 1000;
const LIFETIME: Record<LinkKind, number> = { invite: 72 * HOUR, reset: HOUR };
/** Stops anyone filling a colleague's inbox. */
const MAX_OPEN_RESETS = 3;

/** Creates a single-use link and returns its address. */
export async function newPasswordLink(tx: Tx, userId: string, kind: LinkKind) {
  const token = newToken();
  await tx.passwordLink.create({ data: { tokenHash: hashToken(token), userId, kind, expiresAt: new Date(Date.now() + LIFETIME[kind]) } });
  // After "#", the token never reaches server logs or other sites.
  return new URL(`/set-password#${token}`, config.WEB_ORIGIN).href;
}

async function emailReset(email: string) {
  const user = await db.user.findUnique({ where: { email } });
  if (!user?.passwordHash || user.disabledAt) return;
  await db.passwordLink.deleteMany({ where: { userId: user.id, expiresAt: { lte: new Date() } } });
  if ((await db.passwordLink.count({ where: { userId: user.id } })) >= MAX_OPEN_RESETS) return;
  const link = await newPasswordLink(db, user.id, 'reset');
  await sendEmail(user.email, 'Reset your school system password', `Hello ${user.name},\n\nOpen this link to choose a new password. It works once, within one hour:\n\n${link}\n\nIf you didn't ask for this, ignore this email. Your password stays the same.`);
}

async function openLink(token: string) {
  const link = await db.passwordLink.findUnique({
    where: { tokenHash: hashToken(token), expiresAt: { gt: new Date() }, user: { disabledAt: null } },
    include: { user: true },
  });
  if (!link) throw new ApiError(410, 'link_expired');
  return link;
}

async function setPassword(token: string, password: string) {
  await openLink(token); // refuse a bad link before the slow hashing
  const passwordHash = await hashPassword(password);
  await db.$transaction(async (tx) => {
    const tokenHash = hashToken(token);
    const link = await tx.passwordLink.findUnique({ where: { tokenHash }, include: { user: true } });
    // The delete succeeds for one request only, so a link can't be used twice at once.
    const { count } = await tx.passwordLink.deleteMany({ where: { tokenHash, expiresAt: { gt: new Date() } } });
    if (!link || count === 0) throw new ApiError(410, 'link_expired');
    await tx.user.update({ where: { id: link.userId }, data: { passwordHash } });
    await tx.passwordLink.deleteMany({ where: { userId: link.userId } });
    // Whoever knew the old password is signed out.
    await tx.session.deleteMany({ where: { userId: link.userId } });
    await audit(tx, link.user, link.kind === 'invite' ? 'joined' : 'reset_password', 'user', link.userId);
  });
}

export const passwordRoutes = () => {
  const linkLimit = limitTo(30);
  return [
    route('post', '/auth/forgot', { access: 'public', body: forgotPasswordInput, before: [limitTo(5)] }, async ({ body }) => {
      if (!emailEnabled) throw new ApiError(503, 'email_unavailable');
      // Not waited for, so neither the reply nor its speed shows who has an account.
      void emailReset(body.email).catch((err: unknown) => console.error('Password reset email failed:', err));
    }),
    route('post', '/auth/link', { access: 'public', body: passwordLinkInput, before: [linkLimit] }, async ({ body }) => {
      const { kind, user } = await openLink(body.token);
      return { kind, name: user.name, email: user.email } satisfies PasswordLinkView;
    }),
    route('post', '/auth/password', { access: 'public', body: setPasswordInput, before: [linkLimit] }, ({ body }) => setPassword(body.token, body.password)),
  ];
};
