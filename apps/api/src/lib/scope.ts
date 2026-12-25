import type { Permission } from '@school/shared';
import type { Prisma } from '../generated/prisma/client.ts';
import { scopes, type Actor } from './route.ts';

// These turn a person's scopes into a database filter. Always add the filter to the query, so a
// record outside someone's scope is simply not found.

const nothing = { id: { in: [] as string[] } };

/**
 * Records covered by at least one filter. Use this, never a plain OR: Prisma skips an empty filter
 * inside OR, but here an empty filter means everything.
 */
export const anyOf = <T extends object>(...filters: T[]) => (filters.some((f) => Object.keys(f).length === 0) ? {} : { OR: filters });

/** The students a permission covers. */
export function studentsFor(actor: Actor, permission: Permission): Prisma.StudentWhereInput {
  const held = scopes(actor, permission);
  if (held.some((s) => s === 'school' || s === 'names' || s === 'library')) return {};
  const OR: Prisma.StudentWhereInput[] = [];
  if (held.includes('groups')) OR.push({ groups: { some: { groupId: { in: actor.groups.map((g) => g.id) } } } });
  if (held.includes('class')) OR.push({ classes: { some: { classId: { in: actor.classIds }, to: null } } });
  if (held.includes('department')) OR.push({ groups: { some: { group: { subject: { departmentId: { in: actor.departmentIds } } } } } });
  return OR.length ? { OR } : nothing;
}

/** The teaching groups a permission covers. */
export function groupsFor(actor: Actor, permission: Permission): Prisma.TeachingGroupWhereInput {
  const held = scopes(actor, permission);
  if (held.includes('school')) return {};
  const OR: Prisma.TeachingGroupWhereInput[] = [];
  if (held.includes('groups')) OR.push({ id: { in: actor.groups.map((g) => g.id) } });
  if (held.includes('department')) OR.push({ subject: { departmentId: { in: actor.departmentIds } } });
  return OR.length ? { OR } : nothing;
}

/**
 * Loans or charges a permission covers. A subject teacher sees only their own subject's, and only
 * for students they teach.
 */
export function itemsFor(actor: Actor, permission: Permission) {
  const held = scopes(actor, permission);
  if (held.includes('school')) return {};
  const OR: (Prisma.LoanWhereInput & Prisma.ChargeWhereInput)[] = [];
  if (held.includes('library')) OR.push({ kind: 'library' });
  if (held.includes('department')) OR.push({ kind: 'textbook', subject: { departmentId: { in: actor.departmentIds } } });
  if (held.includes('groups')) {
    for (const g of actor.groups) OR.push({ kind: 'textbook', subjectId: g.subjectId, student: { groups: { some: { groupId: g.id } } } });
  }
  if (held.includes('class')) OR.push({ student: { classes: { some: { classId: { in: actor.classIds }, to: null } } } });
  return OR.length ? { OR } : nothing;
}
