import { createSeedState } from '../data/seedData';
import { normalizePhone } from '../utils/customerMatcher';
import type { ShopSettings, ShopState } from '../types/domain';

const STORAGE_KEY = 'dukaanmitra_ai_state_v1';
const BACKUP_KEY = 'dukaanmitra_ai_local_backup_v1';

export function getShopStorageKey(scopeKey?: string | null): string {
  const clean = scopeKey?.trim();
  return clean ? `${STORAGE_KEY}:${clean}` : STORAGE_KEY;
}

export function getShopBackupKey(scopeKey?: string | null): string {
  const clean = scopeKey?.trim();
  return clean ? `${BACKUP_KEY}:${clean}` : BACKUP_KEY;
}

/** Empty initial state for brand-new shop accounts (never leaks demo or another shop's records). */
export function createEmptyShopState(shopName = 'My Kirana Shop', ownerName = 'Shopkeeper'): ShopState {
  return {
    settings: {
      shopName: shopName.trim() || 'My Kirana Shop',
      ownerName: ownerName.trim() || 'Shopkeeper',
      phone: '',
      address: '',
      upiId: '',
      defaultLanguage: 'en',
      voiceLanguage: 'en-IN',
      voiceFeedbackEnabled: true,
    },
    products: [],
    customers: [],
    bills: [],
    ledger: [],
    nextBillNumber: 1001,
    offerSendLogs: [],
    savedOffers: [],
  };
}

export function hasSavedLocalState(scopeKey?: string | null): boolean {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(getShopStorageKey(scopeKey)) !== null
    );
  } catch {
    return false;
  }
}

/** Saves a one-time safety backup of existing local data without modifying STORAGE_KEY. */
export function saveLocalBackupIfAbsent(state: ShopState, scopeKey?: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const backupKey = getShopBackupKey(scopeKey);
    if (localStorage.getItem(backupKey) !== null) return;
    localStorage.setItem(backupKey, JSON.stringify(state));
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

export interface RemoteStateSnapshot {
  settings: ShopSettings | null;
  nextBillNumber: number;
  products: ShopState['products'];
  customers: ShopState['customers'];
  bills: ShopState['bills'];
  ledger: ShopState['ledger'];
  offerSendLogs?: ShopState['offerSendLogs'];
  savedOffers?: ShopState['savedOffers'];
}

export interface UnsyncedBreakdown {
  customers: number;
  products: number;
  bills: number;
  ledger: number;
  offerSendLogs: number;
  savedOffers: number;
  total: number;
}

function getUnsyncedItems<T extends { id: string }>(
  localItems: T[] | undefined,
  remoteItems: Array<{ id: string }> | undefined,
  seedItems: Array<{ id: string }> | undefined,
): T[] {
  const remoteIds = new Set((remoteItems ?? []).map((item) => item.id));
  const seedIds = new Set((seedItems ?? []).map((item) => item.id));
  return (localItems ?? []).filter(
    (item) => !remoteIds.has(item.id) && !seedIds.has(item.id),
  );
}

/**
 * Returns per-collection counts of local records not present in the remote database,
 * excluding untouched demo seed IDs.
 */
export function getUnsyncedNonSeedBreakdown(
  local: ShopState,
  remote: RemoteIdCollections,
  seed: ShopState = createSeedState(),
): UnsyncedBreakdown {
  const remotePhones = new Set(
    ((remote as Partial<RemoteStateSnapshot>).customers ?? [])
      .map((c) => normalizePhone(c.phone))
      .filter(Boolean),
  );
  const customers = getUnsyncedItems(local.customers, remote.customers, seed.customers).filter(
    (c) => {
      const phone = normalizePhone(c.phone);
      return !phone || !remotePhones.has(phone);
    },
  ).length;
  const products = getUnsyncedItems(local.products, remote.products, seed.products).length;
  const bills = getUnsyncedItems(local.bills, remote.bills, seed.bills).length;
  const ledger = getUnsyncedItems(local.ledger, remote.ledger, seed.ledger).length;
  const offerSendLogs = getUnsyncedItems(
    local.offerSendLogs,
    remote.offerSendLogs,
    seed.offerSendLogs,
  ).length;
  const savedOffers = getUnsyncedItems(
    local.savedOffers,
    remote.savedOffers,
    seed.savedOffers,
  ).length;

  return {
    customers,
    products,
    bills,
    ledger,
    offerSendLogs,
    savedOffers,
    total: customers + products + bills + ledger + offerSendLogs + savedOffers,
  };
}

export function formatUnsyncedBreakdown(breakdown: UnsyncedBreakdown): string {
  const parts: string[] = [];
  if (breakdown.customers > 0) {
    parts.push(`${breakdown.customers} customer${breakdown.customers === 1 ? '' : 's'}`);
  }
  if (breakdown.products > 0) {
    parts.push(`${breakdown.products} product${breakdown.products === 1 ? '' : 's'}`);
  }
  if (breakdown.bills > 0) {
    parts.push(`${breakdown.bills} bill${breakdown.bills === 1 ? '' : 's'}`);
  }
  if (breakdown.ledger > 0) {
    parts.push(`${breakdown.ledger} ledger entr${breakdown.ledger === 1 ? 'y' : 'ies'}`);
  }
  if (breakdown.savedOffers > 0) {
    parts.push(`${breakdown.savedOffers} offer${breakdown.savedOffers === 1 ? '' : 's'}`);
  }
  if (breakdown.offerSendLogs > 0) {
    parts.push(`${breakdown.offerSendLogs} offer log${breakdown.offerSendLogs === 1 ? '' : 's'}`);
  }
  return parts.join(', ');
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
  return getUnsyncedNonSeedBreakdown(local, remote, seed).total;
}

/**
 * Non-destructive cloud-first merge:
 * - Cloud (Supabase) is the source of truth for settings and all shared IDs.
 * - Demo seed records missing from Supabase are dropped once a cloud DB exists.
 * - Genuine unsynced non-seed local records are kept alongside cloud data (never overwritten).
 * - Customers matching an existing cloud 10-digit phone number are not duplicated.
 */
export function mergeRemoteWithUnsyncedLocal(
  local: ShopState,
  remote: RemoteStateSnapshot,
  seed: ShopState = createSeedState(),
): { state: ShopState; breakdown: UnsyncedBreakdown } {
  const remotePhones = new Set(
    remote.customers.map((c) => normalizePhone(c.phone)).filter(Boolean),
  );

  const localOnlyCustomers = getUnsyncedItems(local.customers, remote.customers, seed.customers).filter(
    (c) => {
      const phone = normalizePhone(c.phone);
      return !phone || !remotePhones.has(phone);
    },
  );
  const localOnlyProducts = getUnsyncedItems(local.products, remote.products, seed.products);
  const localOnlyBills = getUnsyncedItems(local.bills, remote.bills, seed.bills);
  const localOnlyLedger = getUnsyncedItems(local.ledger, remote.ledger, seed.ledger);
  const localOnlyOfferLogs = getUnsyncedItems(
    local.offerSendLogs,
    remote.offerSendLogs,
    seed.offerSendLogs,
  );
  const localOnlySavedOffers = getUnsyncedItems(
    local.savedOffers,
    remote.savedOffers,
    seed.savedOffers,
  );

  const breakdown: UnsyncedBreakdown = {
    customers: localOnlyCustomers.length,
    products: localOnlyProducts.length,
    bills: localOnlyBills.length,
    ledger: localOnlyLedger.length,
    offerSendLogs: localOnlyOfferLogs.length,
    savedOffers: localOnlySavedOffers.length,
    total:
      localOnlyCustomers.length +
      localOnlyProducts.length +
      localOnlyBills.length +
      localOnlyLedger.length +
      localOnlyOfferLogs.length +
      localOnlySavedOffers.length,
  };

  const mergedState: ShopState = {
    settings: remote.settings ?? local.settings,
    nextBillNumber:
      localOnlyBills.length > 0
        ? Math.max(remote.nextBillNumber, local.nextBillNumber)
        : remote.nextBillNumber,
    customers: [...localOnlyCustomers, ...remote.customers],
    products: [...localOnlyProducts, ...remote.products],
    bills: [...localOnlyBills, ...remote.bills],
    ledger: [...localOnlyLedger, ...remote.ledger],
    offerSendLogs: [...localOnlyOfferLogs, ...(remote.offerSendLogs ?? [])].slice(0, 100),
    savedOffers: [...localOnlySavedOffers, ...(remote.savedOffers ?? [])],
  };

  return { state: mergedState, breakdown };
}

export function loadShopState(
  scopeKey?: string | null,
  options?: { emptyWhenMissing?: boolean; shopName?: string; ownerName?: string },
): ShopState {
  try {
    const raw = localStorage.getItem(getShopStorageKey(scopeKey));
    if (!raw) {
      return options?.emptyWhenMissing
        ? createEmptyShopState(options.shopName, options.ownerName)
        : createSeedState();
    }
    const parsed = JSON.parse(raw) as Partial<ShopState>;
    if (
      !parsed ||
      !Array.isArray(parsed.products) ||
      !Array.isArray(parsed.customers) ||
      !Array.isArray(parsed.bills) ||
      !Array.isArray(parsed.ledger) ||
      !parsed.settings
    ) {
      return options?.emptyWhenMissing
        ? createEmptyShopState(options.shopName, options.ownerName)
        : createSeedState();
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
    return options?.emptyWhenMissing
      ? createEmptyShopState(options.shopName, options.ownerName)
      : createSeedState();
  }
}

export function saveShopState(state: ShopState, scopeKey?: string | null): void {
  try {
    localStorage.setItem(getShopStorageKey(scopeKey), JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully in constrained browsers.
  }
}

export function clearShopState(scopeKey?: string | null): void {
  try {
    localStorage.removeItem(getShopStorageKey(scopeKey));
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
