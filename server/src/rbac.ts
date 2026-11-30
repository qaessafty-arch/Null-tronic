/**
 * Roles and permissions. Every check runs on the server; the client only hides what it cannot do.
 */
export const ROLES = ['super_admin', 'admin', 'instructor', 'student', 'guest'] as const;
export type Role = (typeof ROLES)[number];

const RANK: Record<Role, number> = { super_admin: 4, admin: 3, instructor: 2, student: 1, guest: 0 };

export type Permission =
  | 'users.read'
  | 'users.manage'
  | 'users.assign_admin'
  | 'audit.read'
  | 'settings.manage'
  | 'courses.manage'
  | 'classrooms.manage'
  | 'projects.own';

const GRANTS: Record<Role, Permission[]> = {
  super_admin: ['users.read', 'users.manage', 'users.assign_admin', 'audit.read', 'settings.manage', 'courses.manage', 'classrooms.manage', 'projects.own'],
  admin: ['users.read', 'users.manage', 'courses.manage', 'classrooms.manage', 'projects.own'],
  instructor: ['courses.manage', 'classrooms.manage', 'projects.own'],
  student: ['projects.own'],
  guest: [],
};

export const can = (role: Role, p: Permission) => GRANTS[role].includes(p);
export const permissionsOf = (role: Role) => [...GRANTS[role]];

/**
 * Can `actor` change or delete the account `target`? Nobody manages an account of equal or higher
 * rank, except a Super Admin, who manages everyone but themselves through these routes.
 */
export function canManage(actor: { id: string; role: Role }, target: { id: string; role: Role }): boolean {
  if (actor.id === target.id) return false;
  if (!can(actor.role, 'users.manage')) return false;
  if (actor.role === 'super_admin') return true;
  return RANK[target.role] < RANK[actor.role];
}

/** Can `actor` give someone the role `role`? Admins assign up to instructor; Super Admins assign any role. */
export function canAssign(actor: { role: Role }, role: Role): boolean {
  if (!can(actor.role, 'users.manage')) return false;
  if (role === 'super_admin' || role === 'admin') return can(actor.role, 'users.assign_admin');
  return RANK[role] < RANK[actor.role];
}
