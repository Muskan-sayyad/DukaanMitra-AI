import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSeedState } from '../data/seedData';
import {
  countUnsyncedNonSeedRecords,
  hasSavedLocalState,
  saveLocalBackupIfAbsent,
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

describe('persistence migration safeguards', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('ignores untouched demo seed records so a fresh Vercel browser loads from Supabase', () => {
    const seed = createSeedState();
    const remote = {
      products: [{ id: 'db-prod-1' }],
      customers: [{ id: 'db-cust-1' }],
      bills: [{ id: 'db-bill-1' }],
      ledger: [{ id: 'db-led-1' }],
      offerSendLogs: [],
      savedOffers: [],
    };
    expect(countUnsyncedNonSeedRecords(seed, remote, seed)).toBe(0);
  });

  it('detects real local-only records missing from Supabase so localStorage is never overwritten', () => {
    const seed = createSeedState();
    const local = {
      ...seed,
      customers: [
        {
          id: 'cust-local-real-1',
          name: 'Kiran Rao',
          phone: '9876543210',
          preferredLanguage: 'te' as const,
          creditLimit: 2000,
          createdAt: '2026-12-20T00:00:00Z',
        },
        ...seed.customers,
      ],
      bills: [
        {
          ...seed.bills[0],
          id: 'bill-local-real-1',
          billNumber: 'DM-1050',
        },
      ],
      ledger: [
        {
          id: 'led-local-real-1',
          customerId: 'cust-local-real-1',
          type: 'payment' as const,
          amount: 200,
          paymentMode: 'upi' as const,
          note: 'UPI payment',
          createdAt: '2026-12-21T00:00:00Z',
        },
      ],
    };

    const remote = {
      products: [],
      customers: [{ id: 'cust-existing-remote' }],
      bills: [],
      ledger: [],
      offerSendLogs: [],
      savedOffers: [],
    };

    expect(countUnsyncedNonSeedRecords(local, remote, seed)).toBe(3);

    // Once migrated into remote, pending count drops to 0.
    const syncedRemote = {
      ...remote,
      customers: [...remote.customers, { id: 'cust-local-real-1' }],
      bills: [{ id: 'bill-local-real-1' }],
      ledger: [{ id: 'led-local-real-1' }],
    };
    expect(countUnsyncedNonSeedRecords(local, syncedRemote, seed)).toBe(0);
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
    const firstBackup = mockStorage.getItem('dukaanmitra_ai_local_backup_v1');
    expect(firstBackup).toBe(originalPayload);

    // Calling again with changed state must NOT overwrite the original backup or STORAGE_KEY.
    const modified = {
      ...seed,
      settings: { ...seed.settings, shopName: 'Modified Shop' },
    };
    saveLocalBackupIfAbsent(modified);
    expect(mockStorage.getItem('dukaanmitra_ai_local_backup_v1')).toBe(originalPayload);
    expect(mockStorage.getItem('dukaanmitra_ai_state_v1')).toBe(originalPayload);
  });
});
