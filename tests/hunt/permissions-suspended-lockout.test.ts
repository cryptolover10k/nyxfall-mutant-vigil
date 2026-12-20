import { describe, expect, it } from 'vitest';
import { canAccess, type Principal } from '../../src/sample/permissions.js';

// HUNT: kills the BooleanLiteral mutant at src/sample/permissions.ts:23,44
// (`return false` -> `return true`) on the suspended-account guard:
//   if (principal.suspended === true) return false;
// A suspended principal must be locked out even for a request that the trailing
// `return true` would otherwise allow. With the replacement in place the guard
// returns `true`, so a suspended viewer reading content is wrongly admitted.

const suspendedViewer: Principal = { id: 'u-susp-viewer', role: 'viewer', suspended: true };
const suspendedEditor: Principal = { id: 'u-susp-editor', role: 'editor', suspended: true };
const suspendedOwner: Principal = { id: 'u-susp-owner', role: 'owner', suspended: true };

describe('canAccess suspended-account lockout', () => {
  it('denies a suspended viewer read access to content', () => {
    // Original code: suspended guard returns false. Mutant: returns true.
    expect(canAccess(suspendedViewer, 'content', 'read')).toBe(false);
  });

  it('denies suspended principals regardless of role or resource', () => {
    expect(canAccess(suspendedOwner, 'admin', 'read')).toBe(false);
    expect(canAccess(suspendedEditor, 'billing', 'write')).toBe(false);
    expect(canAccess(suspendedViewer, 'content', 'write')).toBe(false);
  });

  it('still admits active principals to the same request', () => {
    const activeViewer: Principal = { id: 'u-active-viewer', role: 'viewer', suspended: false };
    expect(canAccess(activeViewer, 'content', 'read')).toBe(true);
    expect(canAccess({ id: 'u-active-editor', role: 'editor' }, 'billing', 'write')).toBe(true);
  });
});
