import { describe, expect, it } from 'vitest';
import { priceOrder } from '../../src/sample/pricing.js';

// HUNT: kills the LogicalOperator mutant at src/sample/pricing.ts:61
// (`options.region ?? 'standard'` -> `options.region && 'standard'`).
// A supplied region must reach taxFor unchanged, so `reduced` codes against the
// reduced rate. With the mutant in place any truthy region collapses to
// 'standard' and the order is taxed at 20% instead of 5%. Omitting the option
// still has to fall back to the standard region.

describe('order region on the nullish fallback at priceOrder', () => {
  it('taxes a reduced-region order at the reduced rate', () => {
    const order = priceOrder([{ sku: 'a', unitPrice: 100, quantity: 1 }], { region: 'reduced' });
    expect(order.subtotal).toBe(100);
    expect(order.discount).toBe(10);
    expect(order.tax).toBe(4.5);
    expect(order.total).toBe(94.5);
  });

  it('taxes an order with no region option at the standard rate', () => {
    const order = priceOrder([{ sku: 'a', unitPrice: 100, quantity: 1 }]);
    expect(order.tax).toBe(18);
    expect(order.total).toBe(108);
  });

  it('taxes an explicit standard-region order at the standard rate', () => {
    const order = priceOrder([{ sku: 'a', unitPrice: 100, quantity: 1 }], { region: 'standard' });
    expect(order.tax).toBe(18);
    expect(order.total).toBe(108);
  });
});
