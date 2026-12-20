import { describe, expect, it } from 'vitest';
import { discountRate, priceOrder } from '../../src/sample/pricing.js';

// HUNT: kills the EqualityOperator mutant at src/sample/pricing.ts:36,7
// (`orderSubtotal >= 500` -> `orderSubtotal > 500`). An order subtotal of exactly 500
// is inside the 20% tier, so the boundary case must still return 0.2. With the
// replacement in place the boundary falls through to the 10% tier.

describe('discountRate large-order boundary at 500', () => {
  it('applies the 20% tier to an order subtotal of exactly 500', () => {
    expect(discountRate(500)).toBe(0.2);
  });

  it('keeps the 20% tier above the boundary and the 10% tier just below it', () => {
    expect(discountRate(600)).toBe(0.2);
    expect(discountRate(499.99)).toBe(0.1);
  });

  it('discounts an order priced at exactly 500 as a large order', () => {
    const order = priceOrder([{ sku: 'a', unitPrice: 250, quantity: 2 }]);
    expect(order.subtotal).toBe(500);
    expect(order.discount).toBe(100);
    expect(order.tax).toBe(80);
    expect(order.total).toBe(480);
  });
});
