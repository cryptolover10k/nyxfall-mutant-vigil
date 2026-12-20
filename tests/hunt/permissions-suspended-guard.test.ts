import { describe, expect, it } from 'vitest';
import { canAccess, type Principal } from '../../src/sample/permissions.js';

// HUNT: kills the BooleanLiteral mutant at src/sample/permissions.ts:23,31
// (`principal.suspended === true` -> `=== false`). Both directions of the guard are
// checked: a suspended principal must be denied even when the request would otherwise
// be allowed, and a principal with an explicit `suspended: false` must not be denied
// by the guard.

const activeViewer: Principal = { id: 'u-viewer-active', role: 'viewer', suspended: false };
const suspendedViewer: Principal = { id: 'u-viewer-suspended', role: 'viewer', suspended: true };
const suspendedEditor: Principal = { id: 'u-editor-suspended', role: 'editor', suspended: true };
const unsuspendedEditor: Principal = { id: 'u-editor', role: 'editor' };

describe('canAccess suspended-account guard', () => {
  it('does not deny a principal that is explicitly not suspended', () => {
    expect(canAccess(activeViewer, 'content', 'read')).toBe(true);
  });

  it('does not deny a principal whose suspended flag is absent', () => {
    expect(canAccess(unsuspendedEditor, 'content', 'write')).toBe(true);
  });

  it('denies a suspended viewer a read that is otherwise allowed', () => {
    expect(canAccess(suspendedViewer, 'content', 'read')).toBe(false);
  });

  it('denies a suspended editor a write that is otherwise allowed', () => {
    expect(canAccess(suspendedEditor, 'content', 'write')).toBe(false);
  });
});
