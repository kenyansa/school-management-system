import cookieParser from 'cookie-parser';
import express, { Router } from 'express';
import helmet from 'helmet';
import { config } from './lib/config.ts';
import { db } from './lib/db.ts';
import { ApiError, errorHandler } from './lib/errors.ts';
import { mount, route, type Route } from './lib/route.ts';
import { authRoutes, requirePassword, requireSameOrigin, requireUser } from './modules/auth.ts';
import { passwordRoutes } from './modules/passwords.ts';
import { clearanceRoutes } from './modules/clearance.ts';
import { commentRoutes } from './modules/saved-comments.ts';
import { examRoutes } from './modules/exams.ts';
import { itemRoutes } from './modules/items.ts';
import { paymentRoutes } from './modules/payments.ts';
import { schoolRoutes } from './modules/school.ts';
import { staffRoutes } from './modules/staff.ts';
import { standInRoutes } from './modules/stand-ins.ts';
import { studentRoutes } from './modules/students.ts';
import { twoFactorRoutes } from './modules/two-factor.ts';

const health = route('get', '/health', { access: 'public' }, async () => {
  await db.$queryRaw`SELECT 1`;
  return { ok: true };
});

/** Every route of the API. The tests read this list, so a new route is checked automatically. */
export const allRoutes = (): Route[] => [health, ...authRoutes(), ...passwordRoutes(), ...twoFactorRoutes, ...staffRoutes, ...schoolRoutes, ...studentRoutes, ...itemRoutes, ...examRoutes, ...commentRoutes, ...standInRoutes, ...paymentRoutes(), ...clearanceRoutes];

/** Builds a fresh app, with its own rate-limit counters. */
export function createApp() {
  const app = express();
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(helmet());
  // Large enough for a CSV of a whole school.
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  const api = Router();
  api.use(requireSameOrigin);
  mount(api, allRoutes(), requireUser, [requirePassword]);
  app.use('/api/v1', api);
  app.use(() => {
    throw new ApiError(404, 'not_found');
  });
  app.use(errorHandler);
  return app;
}
