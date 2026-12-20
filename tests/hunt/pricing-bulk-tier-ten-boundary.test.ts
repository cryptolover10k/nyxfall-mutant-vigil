import { describe, expect, it } from 'vitest';
import { bulkTier } from '../../src/sample/pricing.js';

// HUNT: kills the EqualityOperator mutant at src/sample/pricing.ts:30
// (`quantity >= 10` -> `quantity > 10`). Ten units is the lowest quantity that
// earns bulk tier 1, so the boundary quantity must still map to tier 1; with the
// replacement in place it would fall through to tier 0.

describe('bulkTier ten-unit boundary', () => {
  it('gives exactly ten units the lowest bulk tier', () => {
    expect(bulkTier(10)).toBe(1);
  });

  it('gives nine units no bulk tier', () => {
    expect(bulkTier(9)).toBe(0);
  });

  it('keeps the higher tiers around the boundary', () => {
    expect(bulkTier(11)).toBe(1);
    expect(bulkTier(20)).toBe(2);
    expect(bulkTier(50)).toBe(3);
  });
});
