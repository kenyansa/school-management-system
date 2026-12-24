import { verify } from '@node-rs/argon2';
import type { RequestHandler } from 'express';
import { loginInput, needsTwoFactor, permissions, type Me, type Permission } from '@school/shared';
import { config, isProduction } from '../lib/config.ts';
import { db, toDate, today } from '../lib/db.ts';
import { ApiError } from '../lib/errors.ts';
import { hashPassword } from '../lib/hash.ts';
import { limitTo } from '../lib/rate-limit.ts';
import { can, route, type Actor } from '../lib/route.ts';
import { hashToken, newToken } from '../lib/tokens.ts';

const COOKIE = 'school_session';
const SESSION_MS = 12 * 60 * 60 * 1000;
const cookieOptions = { httpOnly: true, secure: isProduction, sameSite: 'strict', path: '/' } as const;

// Checked when the email is unknown, so response time doesn't reveal which emails exist.
const dummyHash = hashPassword(newToken());

/** Works out what someone may do from their roles and from what they teach now. */
export async function loadActor(user: Pick<Actor, 'id' | 'name' | 'email' | 'roles'>): Promise<Actor> {
  // Leaving students still have to be cleared after the new year has started.
  const inUse = { OR: [{ year: { current: true } }, { final: true }] };
  const [groups, classes, departments] = await Promise.all([
    db.teachingGroup.findMany({ where: { teacherId: user.id, stream: inUse }, select: { id: true, subjectId: true } }),
    // Their own class, and any they are standing in for today.
    db.schoolClass.findMany({ where: { stream: inUse, OR: [{ classTeacherId: user.id }, { standIns: { some: { userId: user.id, endedAt: null, from: { lte: toDate(today()) }, to: { gte: toDate(today()) } } } }] }, select: { id: true } }),
    db.department.findMany({ where: { headId: user.id }, select: { id: true } }),
  ]);
  const held: Actor['held'] = [...user.roles];
  if (groups.length) held.push('teacher');
  if (classes.length) held.push('class_teacher');
  if (departments.length) held.push('head');
  return { ...user, held, groups, classIds: classes.map((c) => c.id), departmentIds: departments.map((d) => d.id) };
}

/** Accepts anyone who gave the right password, even if a second factor is still missing. */
export const requirePassword: RequestHandler = async (req, res, next) => {
  const token: unknown = req.cookies?.[COOKIE];
  if (typeof token !== 'string') throw new ApiError(401, 'not_logged_in');
  const session = await db.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!session || session.expiresAt <= new Date() || session.user.disabledAt) throw new ApiError(401, 'not_logged_in');
  const { id, name, email, roles, totpEnabledAt } = session.user;
  res.locals.actor = await loadActor({ id, name, email, roles });
  res.locals.tokenHash = session.tokenHash;
  // Whoever turned it on must use it, even when their role doesn't need it.
  res.locals.next = session.verified ? null : totpEnabledAt ? 'enter_code' : needsTwoFactor(roles) ? 'set_up_2fa' : null;
  next();
};

const requireSecondFactor: RequestHandler = (_req, res, next) => {
  if (res.locals.next !== null) throw new ApiError(401, 'not_logged_in');
  next();
};
export const requireUser = [requirePassword, requireSecondFactor];

/** CSRF protection on top of the SameSite cookie: changes must come from our own site. */
export const requireSameOrigin: RequestHandler = (req, _res, next) => {
  // M-Pesa sends no origin. Its address holds a secret instead.
  if (req.path.startsWith('/mpesa/callback/')) return next();
  const isRead = req.method === 'GET' || req.method === 'HEAD';
  if (!isRead && req.get('origin') !== new URL(config.WEB_ORIGIN).origin) throw new ApiError(403, 'bad_origin');
  next();
};

export const authRoutes = () => [
  route('post', '/auth/login', { access: 'public', body: loginInput, before: [limitTo(10, { skipSuccessfulRequests: true })] }, async ({ body, res }) => {
    const user = await db.user.findUnique({ where: { email: body.email } });
    const ok = await verify(user?.passwordHash ?? (await dummyHash), body.password);
    // Someone invited has no password yet, and gets the same answer as a wrong one.
    if (!user?.passwordHash || !ok || user.disabledAt) throw new ApiError(401, 'wrong_login');
    const token = newToken();
    await db.session.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    await db.session.create({ data: { tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + SESSION_MS) } });
    res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS });
  }),
  route('post', '/auth/logout', { access: 'password' }, async ({ res }) => {
    await db.session.deleteMany({ where: { tokenHash: res.locals.tokenHash } });
    res.clearCookie(COOKIE, cookieOptions);
  }),
  route('get', '/auth/me', { access: 'password' }, async ({ actor, res }) => {
    const allowed = (Object.keys(permissions) as Permission[]).filter((p) => can(actor, p));
    return { id: actor.id, name: actor.name, roles: actor.roles, permissions: allowed, next: res.locals.next } satisfies Me;
  }),
];
