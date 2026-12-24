import { rateLimit, type Options } from 'express-rate-limit';
import { ApiError } from './errors.ts';

/** Allows `limit` requests per visitor every 15 minutes, counted in this process. */
export const limitTo = (limit: number, options: Partial<Options> = {}) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    handler: () => {
      throw new ApiError(429, 'too_many_requests');
    },
    ...options,
  });
