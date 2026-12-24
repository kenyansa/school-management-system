/** Given to a person by an administrator. */
export const roles = ['admin', 'principal', 'librarian', 'finance', 'clearance'] as const;
export type Role = (typeof roles)[number];

/** These follow from who teaches what, so they end when the work ends. */
export type Position = 'teacher' | 'class_teacher' | 'head';

/**
 * Whose records a permission covers. `names` is the whole school, but only name, class and what
 * the person needs for their job.
 */
export type Scope = 'groups' | 'class' | 'department' | 'library' | 'names' | 'school';

type Grants = Partial<Record<Role | Position, Scope>>;

export const permissions = {
  'student.read': { teacher: 'groups', class_teacher: 'class', head: 'department', librarian: 'names', finance: 'names', clearance: 'school', principal: 'school', admin: 'school' },
  'student.write': { admin: 'school' },
  'structure.read': { teacher: 'school', class_teacher: 'school', head: 'school', librarian: 'school', finance: 'school', clearance: 'school', principal: 'school', admin: 'school' },
  'structure.write': { admin: 'school' },
  'standin.manage': { principal: 'school', admin: 'school' },
  'item.manage': { head: 'department', librarian: 'library' },
  'textbook.lend': { teacher: 'groups', head: 'department' },
  'library.lend': { librarian: 'library' },
  'charge.read': { teacher: 'groups', class_teacher: 'class', head: 'department', librarian: 'library', finance: 'school', clearance: 'school', principal: 'school' },
  'marks.enter': { teacher: 'groups', head: 'department' },
  'marks.approve': { head: 'department', principal: 'school' },
  'exam.manage': { principal: 'school', admin: 'school' },
  'exam.publish': { principal: 'school' },
  'results.read': { teacher: 'groups', class_teacher: 'class', head: 'department', principal: 'school' },
  'report.print': { class_teacher: 'class', principal: 'school' },
  'comment.class': { class_teacher: 'class' },
  'comment.principal': { principal: 'school' },
  'activity.write': { class_teacher: 'class', principal: 'school' },
  'previous.write': { class_teacher: 'class', principal: 'school' },
  'grading.manage': { principal: 'school', admin: 'school' },
  'payment.start': { librarian: 'library', finance: 'school', clearance: 'school' },
  'payment.record': { finance: 'school' },
  'payment.review': { finance: 'school', principal: 'school' },
  'waiver.request': { teacher: 'groups', head: 'department', librarian: 'library', clearance: 'school' },
  'waiver.approve': { principal: 'school' },
  'clearance.read': { teacher: 'groups', head: 'department', librarian: 'library', clearance: 'school', principal: 'school' },
  'clearance.check': { teacher: 'groups', head: 'department' },
  'clearance.office': { clearance: 'school' },
  'user.manage': { admin: 'school' },
  'settings.manage': { admin: 'school' },
  'audit.read': { principal: 'school', admin: 'school' },
} satisfies Record<string, Grants>;

export type Permission = keyof typeof permissions;

/** Every scope a person holds for a permission. Empty means not allowed. */
export function scopesFor(permission: Permission, held: readonly (Role | Position)[]): Scope[] {
  const grants: Grants = permissions[permission];
  return [...new Set(held.flatMap((h) => grants[h] ?? []))];
}

/** People who can move money, see every record or change accounts need a second factor. */
export const needsTwoFactor = (held: readonly Role[]) => held.some((r) => r !== 'librarian');
