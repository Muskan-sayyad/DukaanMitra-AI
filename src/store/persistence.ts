import { createSeedState } from '../data/seedData';
import type { ShopState } from '../types/domain';

const STORAGE_KEY = 'dukaanmitra_ai_state_v1';
const BACKUP_KEY = 'dukaanmitra_ai_local_backup_v1';

export function hasSavedLocalState(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

/** Saves a one-time safety backup of existing local data without modifying STORAGE_KEY. */
export function saveLocalBackupIfAbsent(state: ShopState): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (localStorage.getItem(BACKUP_KEY) !== null) return;
    localStorage.setItem(BACKUP_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully in constrained browsers.
  }
}

export interface RemoteIdCollections {
  products: Array<{ id: string }>;
  customers: Array<{ id: string }>;
  bills: Array<{ id: string }>;
  ledger: Array<{ id: string }>;
  offerSendLogs?: Array<{ id: string }>;
  savedOffers?: Array<{ id: string }>;
}

/**
 * Counts local records not present in the remote database, excluding untouched
 * demo seed IDs so a fresh Vercel browser session always hydrates from Supabase.
 */
export function countUnsyncedNonSeedRecords(
  local: ShopState,
  remote: RemoteIdCollections,
  seed: ShopState = createSeedState(),
): number {
  const countMissing = (
    localItems: Array<{ id: string }> | undefined,
    remoteItems: Array<{ id: string }> | undefined,
    seedItems: Array<{ id: string }> | undefined,
  ): number => {
    const remoteIds = new Set((remoteItems ?? []).map((item) => item.id));
    const seedIds = new Set((seedItems ?? []).map((item) => item.id));
    return (localItems ?? []).filter(
      (item) => !remoteIds.has(item.id) && !seedIds.has(item.id),
    ).length;
  };

  return (
    countMissing(local.customers, remote.customers, seed.customers) +
    countMissing(local.products, remote.products, seed.products) +
    countMissing(local.bills, remote.bills, seed.bills) +
    countMissing(local.ledger, remote.ledger, seed.ledger) +
    countMissing(local.offerSendLogs, remote.offerSendLogs, seed.offerSendLogs) +
    countMissing(local.savedOffers, remote.savedOffers, seed.savedOffers)
  );
}

export function loadShopState(): ShopState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createSeedState();
    const parsed = JSON.parse(raw) as Partial<ShopState>;
    if (
      !parsed ||
      !Array.isArray(parsed.products) ||
      !Array.isArray(parsed.customers) ||
      !Array.isArray(parsed.bills) ||
      !Array.isArray(parsed.ledger) ||
      !parsed.settings
    ) {
      return createSeedState();
    }
    return {
      settings: parsed.settings,
      products: parsed.products,
      customers: parsed.customers,
      bills: parsed.bills,
      ledger: parsed.ledger,
      nextBillNumber: typeof parsed.nextBillNumber === 'number' ? parsed.nextBillNumber : 1001,
      offerSendLogs: Array.isArray(parsed.offerSendLogs) ? parsed.offerSendLogs : [],
      savedOffers: Array.isArray(parsed.savedOffers) ? parsed.savedOffers : [],
    };
  } catch {
    return createSeedState();
  }
}

export function saveShopState(state: ShopState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully in constrained browsers.
  }
}

export function clearShopState(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function exportShopStateJson(state: ShopState): string {
  return JSON.stringify(state, null, 2);
}

export function parseImportedState(rawJson: string): ShopState {
  const parsed = JSON.parse(rawJson) as Partial<ShopState>;
  if (
    !parsed ||
    !parsed.settings ||
    !Array.isArray(parsed.products) ||
    !Array.isArray(parsed.customers) ||
    !Array.isArray(parsed.bills) ||
    !Array.isArray(parsed.ledger)
  ) {
    throw new Error('Invalid DukaanMitra backup file format.');
  }
  return {
    settings: parsed.settings,
    products: parsed.products,
    customers: parsed.customers,
    bills: parsed.bills,
    ledger: parsed.ledger,
    nextBillNumber: typeof parsed.nextBillNumber === 'number' ? parsed.nextBillNumber : 1001,
    offerSendLogs: Array.isArray(parsed.offerSendLogs) ? parsed.offerSendLogs : [],
    savedOffers: Array.isArray(parsed.savedOffers) ? parsed.savedOffers : [],
  };
}
