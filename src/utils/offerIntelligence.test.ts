import { describe, expect, it } from 'vitest';
import { createSeedState } from '../data/seedData';
import {
  buildCustomerOfferSummaries,
  getFastSellingProducts,
  getLoyalCustomers,
  getPendingRecoveryCustomers,
  getSlowMovingProducts,
} from './offerIntelligence';

describe('offerIntelligence', () => {
  it('summarizes customer purchase history and balances without exposing phone or PII', () => {
    const state = createSeedState();
    const summaries = buildCustomerOfferSummaries(state);
    expect(summaries.length).toBe(state.customers.length);

    const raju = summaries.find((c) => c.id === 'cust-raju')!;
    expect(raju.purchaseCount).toBeGreaterThanOrEqual(2);
    expect(raju.totalSpending).toBeGreaterThan(0);
    expect(raju.outstandingBalance).toBeGreaterThan(0);
    expect(raju.frequentlyPurchasedProducts.length).toBeGreaterThan(0);
    expect(raju.hasPhone).toBe(true);

    // Ensure no phone/address/notes leak into the AI summary payload
    const serialized = JSON.stringify(summaries);
    for (const cust of state.customers) {
      expect(serialized).not.toContain(cust.phone);
      if (cust.address) {
        expect(serialized).not.toContain(cust.address);
      }
    }
  });

  it('targets pending payment recovery and loyal customers accurately', () => {
    const state = createSeedState();
    const summaries = buildCustomerOfferSummaries(state);

    const recovery = getPendingRecoveryCustomers(summaries);
    expect(recovery.length).toBeGreaterThan(0);
    expect(recovery.every((c) => c.outstandingBalance > 0)).toBe(true);

    const loyal = getLoyalCustomers(summaries);
    expect(loyal.length).toBeGreaterThan(0);
    expect(loyal.every((c) => c.purchaseCount >= 1)).toBe(true);
  });

  it('identifies slow-moving and fast-selling stocked inventory items', () => {
    const state = createSeedState();
    const outOfStock = { ...state.products[0], id: 'prod-zero', stock: 0, unitsSold30d: 0 };
    const products = [...state.products, outOfStock];

    const slow = getSlowMovingProducts(products, 4);
    const fast = getFastSellingProducts(products, 4);

    expect(slow.every((p) => p.stock > 0)).toBe(true);
    expect(fast.every((p) => p.stock > 0)).toBe(true);
    expect(slow[0].unitsSold30d).toBeLessThanOrEqual(slow[slow.length - 1].unitsSold30d);
    expect(fast[0].unitsSold30d).toBeGreaterThanOrEqual(fast[fast.length - 1].unitsSold30d);
  });

  it('handles empty customer history gracefully', () => {
    const state = createSeedState();
    state.customers = [];
    state.bills = [];
    state.ledger = [];

    const summaries = buildCustomerOfferSummaries(state);
    expect(summaries).toEqual([]);
    expect(getPendingRecoveryCustomers(summaries)).toEqual([]);
    expect(getLoyalCustomers(summaries)).toEqual([]);
  });
});
