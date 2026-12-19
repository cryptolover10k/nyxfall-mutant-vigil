/**
 * SAMPLE TARGET — role checks for the bundled fixture. Under-tested on purpose:
 * suspended accounts, viewer writes and billing access boundaries are not covered.
 */

export type Role = 'owner' | 'admin' | 'editor' | 'viewer';
export type Resource = 'admin' | 'billing' | 'content';
export type Action = 'read' | 'write';

export interface Principal {
  readonly id: string;
  readonly role: Role;
  readonly suspended?: boolean;
}

const ADMIN_ROLES: readonly Role[] = ['owner', 'admin'];

export function isAdmin(principal: Principal): boolean {
  return ADMIN_ROLES.includes(principal.role);
}

export function canAccess(principal: Principal, resource: Resource, action: Action): boolean {
  if (principal.suspended === true) return false;
  if (resource === 'admin') return isAdmin(principal);
  if (action === 'write' && principal.role === 'viewer') return false;
  if (resource === 'billing') return isAdmin(principal) || principal.role === 'editor';
  return true;
}
