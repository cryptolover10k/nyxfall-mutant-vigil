import { describe, expect, it } from 'vitest';
import { bulkTier } from '../../src/sample/pricing.js';

// HUNT: kills the EqualityOperator mutant at src/sample/pricing.ts:29
// (`quantity >= 20` -> `quantity > 20`). Exactly 20 units sits on the 20+ tier
// boundary, so the original returns tier 2 while the mutant drops it to tier 1.

describe('bulkTier at the 20-unit boundary', () => {
  it('assigns exactly 20 units to the 20+ tier', () => {
    expect(bulkTier(20)).toBe(2);
  });

  it('keeps 19 units in the lower tier', () => {
    expect(bulkTier(19)).toBe(1);
  });

  it('assigns quantities above 20 to the 20+ tier', () => {
    expect(bulkTier(21)).toBe(2);
    expect(bulkTier(49)).toBe(2);
  });
});
