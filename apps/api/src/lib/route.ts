import type { Request, RequestHandler, Response, Router } from 'express';
import { scopesFor, type Permission, type Position, type Role, type Scope } from '@school/shared';
import type { ZodType } from 'zod';
import { ApiError } from './errors.ts';

/** Whoever is signed in, with everything needed to decide what they may touch. */
export interface Actor {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  held: (Role | Position)[];
  /** What they teach now, and the leaving groups they still have to clear. */
  groups: { id: string; subjectId: string }[];
  classIds: string[];
  departmentIds: string[];
}

export const scopes = (actor: Actor, permission: Permission): Scope[] => scopesFor(permission, actor.held);
export const can = (actor: Actor, permission: Permission) => scopes(actor, permission).length > 0;
export function must(actor: Actor, permission: Permission | Permission[]) {
  if (![permission].flat().some((p) => can(actor, p))) throw new ApiError(403, 'not_allowed');
}

/** A list means any one of them. `public` needs no sign-in, `password` accepts someone who still lacks a second factor. */
export type Access = Permission | Permission[] | 'public' | 'password';

interface Context<B, Q> {
  req: Request;
  res: Response;
  actor: Actor;
  body: B;
  query: Q;
  /** A path parameter that must be an id. Anything else is simply not found. */
  id: (name?: string) => string;
}

export interface Route {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  access: Access;
  before: RequestHandler[];
  handle: RequestHandler;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Describes one API route. What the handler returns is sent as JSON; nothing means 204.
 * Every route goes through here, which is how the tests can check each one's access rule.
 */
export function route<B = undefined, Q = undefined>(
  method: Route['method'],
  path: string,
  options: { access: Access; body?: ZodType<B>; query?: ZodType<Q>; status?: number; before?: RequestHandler[] },
  run: (context: Context<B, Q>) => Promise<unknown>,
): Route {
  return {
    method,
    path,
    access: options.access,
    before: options.before ?? [],
    handle: async (req, res) => {
      const actor = res.locals.actor as Actor;
      if (options.access !== 'public' && options.access !== 'password') must(actor, options.access);
      const result = await run({
        req,
        res,
        actor,
        body: options.body?.parse(req.body) as B,
        query: options.query?.parse(req.query) as Q,
        id: (name = 'id') => {
          const value = String(req.params[name]);
          if (!UUID.test(value)) throw new ApiError(404, 'not_found');
          return value;
        },
      });
      if (res.headersSent) return;
      if (result === undefined) res.status(204).end();
      else res.status(options.status ?? 200).json(result);
    },
  };
}

export function mount(router: Router, routes: Route[], signedIn: RequestHandler[], password: RequestHandler[]) {
  for (const r of routes) {
    const guard = r.access === 'public' ? [] : r.access === 'password' ? password : signedIn;
    router[r.method](r.path, ...guard, ...r.before, r.handle);
  }
}
