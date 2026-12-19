import { describe, expect, it } from 'vitest';
import { bulkTier, discountRate, priceOrder, subtotal, taxFor } from '../../src/sample/pricing.js';

// SAMPLE TARGET TESTS — intentionally weak. Only happy paths are covered, so
// the boundary (>= vs >), inversion and arithmetic mutants survive the baseline run.

describe('sample pricing (weak suite)', () => {
  it('sums line items', () => {
    expect(subtotal([{ sku: 'a', unitPrice: 50, quantity: 2 }])).toBe(100);
  });

  it('applies the large-order discount', () => {
    expect(discountRate(600)).toBe(0.2);
    expect(discountRate(0)).toBe(0);
  });

  it('maps large quantities to the top bulk tier', () => {
    expect(bulkTier(60)).toBe(3);
    expect(bulkTier(0)).toBe(0);
  });

  it('taxes the standard region', () => {
    expect(taxFor(100)).toBe(20);
  });

  it('prices an order end to end', () => {
    const order = priceOrder([{ sku: 'a', unitPrice: 300, quantity: 2 }]);
    expect(order.subtotal).toBe(600);
    expect(order.discount).toBe(120);
    expect(order.tax).toBe(96);
    expect(order.total).toBe(576);
  });
});
