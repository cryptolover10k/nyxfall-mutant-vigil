/**
 * SAMPLE TARGET — bundled fixture for demonstrating the vigil end to end.
 * It is deliberately simple and deliberately under-tested; do not present it as
 * production pricing logic.
 */

export interface LineItem {
  readonly sku: string;
  readonly unitPrice: number;
  readonly quantity: number;
}

export type TaxRegion = 'standard' | 'reduced';

export const STANDARD_TAX_RATE = 0.2;
export const REDUCED_TAX_RATE = 0.05;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function subtotal(items: readonly LineItem[]): number {
  return round2(items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0));
}

/** Bulk tiers by unit count: 10+, 20+ and 50+ units. */
export function bulkTier(quantity: number): number {
  if (quantity >= 50) return 3;
  if (quantity >= 20) return 2;
  if (quantity >= 10) return 1;
  return 0;
}

/** Discount boundary: at or above 100 gets 10%, at or above 500 gets 20%. */
export function discountRate(orderSubtotal: number): number {
  if (orderSubtotal >= 500) return 0.2;
  if (orderSubtotal >= 100) return 0.1;
  return 0;
}

export function taxFor(amount: number, region: TaxRegion = 'standard'): number {
  const rate = region === 'reduced' ? REDUCED_TAX_RATE : STANDARD_TAX_RATE;
  return round2(amount * rate);
}

export interface OrderOptions {
  readonly region?: TaxRegion;
}

export interface PricedOrder {
  readonly subtotal: number;
  readonly discount: number;
  readonly tax: number;
  readonly total: number;
}

export function priceOrder(items: readonly LineItem[], options: OrderOptions = {}): PricedOrder {
  const orderSubtotal = subtotal(items);
  const discount = round2(orderSubtotal * discountRate(orderSubtotal));
  const taxable = orderSubtotal - discount;
  const tax = taxFor(taxable, options.region ?? 'standard');
  return { subtotal: orderSubtotal, discount, tax, total: round2(taxable + tax) };
}
