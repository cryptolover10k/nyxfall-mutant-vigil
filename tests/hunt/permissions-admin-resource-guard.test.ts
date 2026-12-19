import { describe, expect, it } from 'vitest';
import { canAccess, type Principal } from '../../src/sample/permissions.js';

// HUNT: kills the ConditionalExpression mutant at src/sample/permissions.ts:24
// (`resource === 'admin'` -> `false`). A non-admin requesting the admin area must be
// denied by that guard; with the guard forced false, the call falls through to the
// trailing `return true` and wrongly grants access.

const owner: Principal = { id: 'u-owner', role: 'owner' };
const editor: Principal = { id: 'u-editor', role: 'editor' };
const viewer: Principal = { id: 'u-viewer', role: 'viewer' };

describe('canAccess admin resource guard', () => {
  it('denies an editor the admin resource', () => {
    expect(canAccess(editor, 'admin', 'read')).toBe(false);
  });

  it('denies a viewer the admin resource', () => {
    expect(canAccess(viewer, 'admin', 'read')).toBe(false);
  });

  it('still allows an owner into the admin resource', () => {
    expect(canAccess(owner, 'admin', 'read')).toBe(true);
  });
});
