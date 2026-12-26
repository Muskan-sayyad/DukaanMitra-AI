import { createSeedState } from '../data/seedData';
import type { ShopState } from '../types/domain';

const STORAGE_KEY = 'dukaanmitra_ai_state_v1';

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
  };
}
