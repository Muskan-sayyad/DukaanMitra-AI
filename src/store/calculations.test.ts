import { describe, expect, it } from 'vitest';
import { createSeedState } from '../data/seedData';
import {
  buildBillItems,
  buildShopContextForAI,
  getCustomerBalance,
  getCustomerOldestPendingDays,
  getProductMarginPct,
  getProductMarginRs,
  getTotalOutstandingCredit,
} from './calculations';
import type { LedgerEntry } from '../types/domain';

describe('calculations', () => {
  it('computes accurate product margin in rupees and percentage', () => {
    const product = { costPrice: 120, sellingPrice: 150 };
    expect(getProductMarginRs(product)).toBe(30);
    expect(getProductMarginPct(product)).toBe(20);
    expect(getProductMarginPct({ costPrice: 0, sellingPrice: 0 })).toBe(0);
  });

  it('computes customer balance purely from credit and payment ledger entries', () => {
    const ledger: LedgerEntry[] = [
      { id: '1', customerId: 'c1', type: 'credit', amount: 500, note: 'Bill 1', createdAt: '2026-12-01T10:00:00Z' },
      { id: '2', customerId: 'c1', type: 'credit', amount: 300, note: 'Bill 2', createdAt: '2026-12-05T10:00:00Z' },
      { id: '3', customerId: 'c1', type: 'payment', amount: 550, note: 'UPI', createdAt: '2026-12-07T10:00:00Z' },
      { id: '4', customerId: 'c2', type: 'credit', amount: 200, note: 'Bill 3', createdAt: '2026-12-08T10:00:00Z' },
    ];
    expect(getCustomerBalance('c1', ledger)).toBe(250);
    expect(getCustomerBalance('c2', ledger)).toBe(200);
    expect(getCustomerBalance('c3', ledger)).toBe(0);
  });

  it('computes bill line totals and profits correctly', () => {
    const state = createSeedState();
    const rice = state.products.find((p) => p.id === 'prod-rice')!;
    const items = buildBillItems([{ product: rice, quantity: 2.5 }]);
    expect(items).toHaveLength(1);
    expect(items[0].lineTotal).toBe(rice.sellingPrice * 2.5);
    expect(items[0].lineProfit).toBe((rice.sellingPrice - rice.costPrice) * 2.5);
  });

  it('computes oldest pending days using FIFO payment allocation', () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const ledger: LedgerEntry[] = [
      { id: '1', customerId: 'c1', type: 'credit', amount: 400, note: 'Old', createdAt: tenDaysAgo },
      { id: '2', customerId: 'c1', type: 'credit', amount: 250, note: 'Recent', createdAt: threeDaysAgo },
      { id: '3', customerId: 'c1', type: 'payment', amount: 450, note: 'Paid old + partial', createdAt: threeDaysAgo },
    ];
    expect(getCustomerOldestPendingDays('c1', ledger)).toBeGreaterThanOrEqual(2);
    expect(getCustomerOldestPendingDays('c1', ledger)).toBeLessThanOrEqual(4);
  });

  it('builds consistent AI shop context from seed data', () => {
    const state = createSeedState();
    const totalPending = getTotalOutstandingCredit(state.customers, state.ledger);
    const context = buildShopContextForAI(state);
    expect(totalPending).toBeGreaterThan(0);
    expect(context.summary.totalPendingCredit).toBe(totalPending);
    expect(context.inventory.length).toBe(state.products.length);
  });
});
