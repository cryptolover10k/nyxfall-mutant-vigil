import { describe, expect, it } from 'vitest';
import { canAccess, type Principal } from '../../src/sample/permissions.js';

// HUNT: kills the ConditionalExpression mutant at src/sample/permissions.ts:25,29
// (`principal.role === 'viewer'` -> `true`). The viewer-only write guard must not fire
// for other roles: a non-viewer writing content falls through to the trailing
// `return true`. With the condition forced to `true`, every write is denied.

const owner: Principal = { id: 'u-owner', role: 'owner' };
const admin: Principal = { id: 'u-admin', role: 'admin' };
const editor: Principal = { id: 'u-editor', role: 'editor' };
const viewer: Principal = { id: 'u-viewer', role: 'viewer' };

describe('canAccess viewer subset of the write guard', () => {
  it('allows an editor to write content', () => {
    expect(canAccess(editor, 'content', 'write')).toBe(true);
  });

  it('allows an owner and an admin to write content', () => {
    expect(canAccess(owner, 'content', 'write')).toBe(true);
    expect(canAccess(admin, 'content', 'write')).toBe(true);
  });

  it('still denies a viewer a write', () => {
    expect(canAccess(viewer, 'content', 'write')).toBe(false);
  });
});
