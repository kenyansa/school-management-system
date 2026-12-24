import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

/** An expected failure. `code` is stable, so the web app can translate it. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(code);
  }
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: err.code, details: err.details });
  } else if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    res.status(400).json({ error: 'invalid_input', details });
  } else if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
    res.status(err.status).json({ error: 'invalid_input' });
  } else {
    console.error(err);
    res.status(500).json({ error: 'server_error' });
  }
};
