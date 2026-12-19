import { describe, expect, it } from 'vitest';
import { canAccess, isAdmin, type Principal } from '../../src/sample/permissions.js';

// SAMPLE TARGET TESTS — intentionally weak. Suspended accounts, viewer writes and
// billing boundaries are untested, so several conditional/equality mutants survive.

const admin: Principal = { id: 'u-admin', role: 'admin' };
const viewer: Principal = { id: 'u-viewer', role: 'viewer' };

describe('sample permissions (weak suite)', () => {
  it('recognises administrators', () => {
    expect(isAdmin(admin)).toBe(true);
    expect(isAdmin(viewer)).toBe(false);
  });

  it('lets admins into the admin area', () => {
    expect(canAccess(admin, 'admin', 'write')).toBe(true);
  });

  it('lets viewers read content', () => {
    expect(canAccess(viewer, 'content', 'read')).toBe(true);
  });
});
