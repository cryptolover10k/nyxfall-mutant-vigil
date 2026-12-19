import { describe, expect, it } from 'vitest';
import { canAccess, type Principal } from '../../src/sample/permissions.js';

// HUNT: kills the ConditionalExpression mutant at src/sample/permissions.ts:26
// (`isAdmin(principal) || principal.role === 'editor'` -> `true`). A viewer reading
// billing passes the earlier suspended/write guards but must be denied by the billing
// expression; with it forced true, the call wrongly grants billing access.

const owner: Principal = { id: 'u-owner', role: 'owner' };
const admin: Principal = { id: 'u-admin', role: 'admin' };
const editor: Principal = { id: 'u-editor', role: 'editor' };
const viewer: Principal = { id: 'u-viewer', role: 'viewer' };

describe('canAccess billing access boundaries', () => {
  it('denies a viewer read access to billing', () => {
    expect(canAccess(viewer, 'billing', 'read')).toBe(false);
  });

  it('allows an editor read access to billing', () => {
    expect(canAccess(editor, 'billing', 'read')).toBe(true);
  });

  it('allows admins and owners read access to billing', () => {
    expect(canAccess(admin, 'billing', 'read')).toBe(true);
    expect(canAccess(owner, 'billing', 'read')).toBe(true);
  });
});
