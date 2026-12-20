import { describe, expect, it } from 'vitest';
import { bulkTier } from '../../src/sample/pricing.js';

// HUNT: kills the EqualityOperator mutant at src/sample/pricing.ts:28,7
// (`quantity >= 50` -> `quantity > 50`). Exactly 50 units is the boundary of the
// top bulk tier: with the mutant in place 50 falls through to the 20+ tier (2).

describe('bulkTier top-tier boundary', () => {
  it('assigns the top bulk tier to exactly 50 units', () => {
    expect(bulkTier(50)).toBe(3);
  });

  it('still assigns the top bulk tier above the boundary', () => {
    expect(bulkTier(51)).toBe(3);
  });

  it('keeps 49 units in the next tier down', () => {
    expect(bulkTier(49)).toBe(2);
  });
});
