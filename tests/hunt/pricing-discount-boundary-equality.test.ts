import { describe, expect, it } from 'vitest';
import { discountRate, priceOrder } from '../../src/sample/pricing.js';

// HUNT: kills the EqualityOperator mutant at src/sample/pricing.ts:37
// (`orderSubtotal >= 100` -> `orderSubtotal > 100`). The boundary is inclusive:
// an order subtotal of exactly 100 must still earn the 10% discount. With the
// mutant in place, 100 falls through to `return 0`, and a 99.99 order is the
// nearest neighbour that must keep yielding no discount.

describe('discount rate at the 100 subtotal boundary', () => {
  it('grants the 10% discount for an order subtotal of exactly 100', () => {
    expect(discountRate(100)).toBe(0.1);
  });

  it('still grants no discount just below 100', () => {
    expect(discountRate(99.99)).toBe(0);
  });

  it('applies the boundary discount when pricing an order of exactly 100', () => {
    const order = priceOrder([{ sku: 'a', unitPrice: 50, quantity: 2 }]);
    expect(order.subtotal).toBe(100);
    expect(order.discount).toBe(10);
    expect(order.tax).toBe(18);
    expect(order.total).toBe(108);
  });
});
