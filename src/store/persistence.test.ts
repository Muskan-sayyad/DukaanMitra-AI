import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSeedState } from '../data/seedData';
import {
  countUnsyncedNonSeedRecords,
  createEmptyShopState,
  formatUnsyncedBreakdown,
  getShopBackupKey,
  getShopStorageKey,
  getUnsyncedNonSeedBreakdown,
  hasSavedLocalState,
  loadShopState,
  mergeRemoteWithUnsyncedLocal,
  saveLocalBackupIfAbsent,
  saveShopState,
} from './persistence';

function createMockStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('persistence migration safeguards & cross-browser merge', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('ignores untouched demo seed records so a fresh browser loads exact cloud state', () => {
    const seed = createSeedState();
    const remote = {
      settings: { ...seed.settings, shopName: 'Cloud Kirana' },
      nextBillNumber: 1055,
      products: [
        {
          id: 'db-prod-1',
          name: 'Cloud Rice',
          aliases: ['rice'],
          category: 'Grains',
          unit: 'kg' as const,
          costPrice: 50,
          sellingPrice: 60,
          stock: 40,
          lowStockThreshold: 5,
          unitsSold30d: 10,
        },
      ],
      customers: [
        {
          id: 'db-cust-chrome',
          name: 'Chrome Customer',
          phone: '9123456780',
          preferredLanguage: 'en' as const,
          creditLimit: 3000,
          createdAt: '2026-12-26T10:00:00Z',
        },
      ],
      bills: [],
      ledger: [],
      offerSendLogs: [],
      savedOffers: [],
    };

    expect(countUnsyncedNonSeedRecords(seed, remote, seed)).toBe(0);

    const { state: merged, breakdown } = mergeRemoteWithUnsyncedLocal(seed, remote, seed);
    expect(breakdown.total).toBe(0);
    // Demo seed rows must be removed when cloud DB exists.
    expect(merged.customers).toHaveLength(1);
    expect(merged.customers[0].id).toBe('db-cust-chrome');
    expect(merged.products).toHaveLength(1);
    expect(merged.products[0].id).toBe('db-prod-1');
    expect(merged.bills).toHaveLength(0);
    expect(merged.ledger).toHaveLength(0);
    expect(merged.settings.shopName).toBe('Cloud Kirana');
    expect(merged.nextBillNumber).toBe(1055);
  });

  it('merges Chrome cloud records with Firefox unsynced local records without overwriting either', () => {
    const seed = createSeedState();
    const firefoxLocal = {
      ...seed,
      nextBillNumber: 1020,
      customers: [
        {
          id: 'cust-ff-unsynced',
          name: 'Firefox Local Customer',
          phone: '9876500001',
          preferredLanguage: 'te' as const,
          creditLimit: 2000,
          createdAt: '2026-12-20T00:00:00Z',
        },
        ...seed.customers,
      ],
      savedOffers: [
        {
          id: 'offer-ff-unsynced',
          title: 'Local Offer',
          type: 'combo' as const,
          items: [],
          originalTotal: 100,
          offerPrice: 90,
          discountAmount: 10,
          discountPct: 10,
          unitCostTotal: 70,
          estimatedProfit: 20,
          profitMarginPct: 22.2,
          reasoning: 'Test',
          targetAudience: 'All',
          promoMessage: 'Hi',
        },
      ],
    };

    const cloudFromChrome = {
      settings: { ...seed.settings, shopName: 'Live Cloud Shop' },
      nextBillNumber: 1012,
      products: [],
      customers: [
        {
          id: 'cust-chrome-new',
          name: 'Added In Chrome',
          phone: '9988001122',
          preferredLanguage: 'hi' as const,
          creditLimit: 4000,
          createdAt: '2026-12-26T12:00:00Z',
        },
      ],
      bills: [],
      ledger: [],
      offerSendLogs: [],
      savedOffers: [],
    };

    const { state: merged, breakdown } = mergeRemoteWithUnsyncedLocal(
      firefoxLocal,
      cloudFromChrome,
      seed,
    );

    expect(breakdown.customers).toBe(1);
    expect(breakdown.savedOffers).toBe(1);
    expect(breakdown.total).toBe(2);
    expect(formatUnsyncedBreakdown(breakdown)).toBe('1 customer, 1 offer');

    // Both Chrome's cloud customer AND Firefox's unsynced local customer appear.
    const customerIds = merged.customers.map((c) => c.id);
    expect(customerIds).toContain('cust-chrome-new');
    expect(customerIds).toContain('cust-ff-unsynced');
    // Demo seed customers must NOT be re-added.
    expect(customerIds).not.toContain('cust-raju');
    // Unsynced offer preserved.
    expect(merged.savedOffers?.map((o) => o.id)).toEqual(['offer-ff-unsynced']);
    // Cloud settings win as source of truth.
    expect(merged.settings.shopName).toBe('Live Cloud Shop');
  });

  it('prevents duplicate customers during merge when normalized phone matches cloud', () => {
    const seed = createSeedState();
    const local = {
      ...seed,
      customers: [
        {
          id: 'cust-local-dup-phone',
          name: 'Ramesh Duplicate',
          phone: '+91 98765 43210',
          preferredLanguage: 'hi' as const,
          creditLimit: 2000,
          createdAt: '2026-12-20T00:00:00Z',
        },
      ],
    };
    const remote = {
      settings: seed.settings,
      nextBillNumber: 1010,
      products: [],
      customers: [
        {
          id: 'cust-cloud-canonical',
          name: 'Ramesh Sharma',
          phone: '9876543210',
          preferredLanguage: 'hi' as const,
          creditLimit: 5000,
          createdAt: '2026-12-10T00:00:00Z',
        },
      ],
      bills: [],
      ledger: [],
      offerSendLogs: [],
      savedOffers: [],
    };

    const { state: merged, breakdown } = mergeRemoteWithUnsyncedLocal(local, remote, seed);
    expect(breakdown.customers).toBe(0);
    expect(merged.customers).toHaveLength(1);
    expect(merged.customers[0].id).toBe('cust-cloud-canonical');
  });

  it('reports exact breakdown across all collections', () => {
    const seed = createSeedState();
    const local = {
      ...seed,
      customers: [
        {
          id: 'cust-new-1',
          name: 'A',
          phone: '9000000001',
          preferredLanguage: 'en' as const,
          creditLimit: 1000,
          createdAt: '2026-12-25T00:00:00Z',
        },
      ],
      bills: [{ ...seed.bills[0], id: 'bill-new-1', billNumber: 'DM-1050' }],
      ledger: [
        {
          id: 'led-new-1',
          customerId: 'cust-new-1',
          type: 'payment' as const,
          amount: 150,
          note: 'Cash',
          createdAt: '2026-12-25T00:00:00Z',
        },
      ],
      offerSendLogs: [
        {
          id: 'log-new-1',
          offerId: 'o1',
          offerTitle: 'Deal',
          customerId: 'cust-new-1',
          customerName: 'A',
          phone: '9000000001',
          language: 'en' as const,
          message: 'Hi',
          status: 'prepared' as const,
          preparedAt: '2026-12-25T00:00:00Z',
        },
      ],
    };
    const remote = {
      products: [],
      customers: [],
      bills: [],
      ledger: [],
      offerSendLogs: [],
      savedOffers: [],
    };

    const breakdown = getUnsyncedNonSeedBreakdown(local, remote, seed);
    expect(breakdown).toEqual({
      customers: 1,
      products: 0,
      bills: 1,
      ledger: 1,
      offerSendLogs: 1,
      savedOffers: 0,
      total: 4,
    });
    expect(formatUnsyncedBreakdown(breakdown)).toBe(
      '1 customer, 1 bill, 1 ledger entry, 1 offer log',
    );
  });

  it('checks hasSavedLocalState and creates a one-time backup without altering STORAGE_KEY', () => {
    const mockStorage = createMockStorage();
    vi.stubGlobal('localStorage', mockStorage);

    expect(hasSavedLocalState()).toBe(false);

    const seed = createSeedState();
    const originalPayload = JSON.stringify(seed);
    mockStorage.setItem('dukaanmitra_ai_state_v1', originalPayload);
    expect(hasSavedLocalState()).toBe(true);

    saveLocalBackupIfAbsent(seed);
    expect(mockStorage.getItem('dukaanmitra_ai_local_backup_v1')).toBe(originalPayload);

    const modified = {
      ...seed,
      settings: { ...seed.settings, shopName: 'Modified Shop' },
    };
    saveLocalBackupIfAbsent(modified);
    expect(mockStorage.getItem('dukaanmitra_ai_local_backup_v1')).toBe(originalPayload);
    expect(mockStorage.getItem('dukaanmitra_ai_state_v1')).toBe(originalPayload);
  });

  it('isolates localStorage and backup keys strictly per shop_id', () => {
    const mockStorage = createMockStorage();
    vi.stubGlobal('localStorage', mockStorage);

    expect(getShopStorageKey('shop-a')).toBe('dukaanmitra_ai_state_v1:shop-a');
    expect(getShopBackupKey('shop-b')).toBe('dukaanmitra_ai_local_backup_v1:shop-b');

    const shopAState = createEmptyShopState('Shop A Kirana', 'Owner A');
    shopAState.customers.push({
      id: 'cust-a-1',
      name: 'Customer Alpha',
      phone: '9848011111',
      preferredLanguage: 'te',
      creditLimit: 3000,
      createdAt: '2026-12-27T00:00:00Z',
    });
    saveShopState(shopAState, 'shop-a');

    // Shop B starts completely empty and cannot see Shop A's cached customer!
    const loadedB = loadShopState('shop-b', {
      emptyWhenMissing: true,
      shopName: 'Shop B Mart',
      ownerName: 'Owner B',
    });
    expect(loadedB.customers).toEqual([]);
    expect(loadedB.products).toEqual([]);
    expect(loadedB.settings.shopName).toBe('Shop B Mart');

    // Shop A's cache remains intact.
    const loadedA = loadShopState('shop-a', { emptyWhenMissing: true });
    expect(loadedA.customers).toHaveLength(1);
    expect(loadedA.customers[0].name).toBe('Customer Alpha');
  });
});
