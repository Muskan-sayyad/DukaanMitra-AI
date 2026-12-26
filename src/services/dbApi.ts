import { buildApiUrl } from '../config/api';
import { buildAuthHeaders } from '../lib/supabase';
import type {
  Bill,
  BillItem,
  Customer,
  DbMigrateResult,
  DbStatus,
  LangCode,
  LedgerEntry,
  OfferSendLog,
  PaymentMode,
  Product,
  ShopSettings,
  ShopState,
  SmartOffer,
} from '../types/domain';
import { isBrowserOnline } from '../utils/connectivity';
import { ApiError } from './api';

export interface DbStateResponse {
  hasData: boolean;
  counts: Record<string, number>;
  settings: ShopSettings | null;
  nextBillNumber: number;
  products: Product[];
  customers: Customer[];
  bills: Bill[];
  ledger: LedgerEntry[];
  offerSendLogs: OfferSendLog[];
  savedOffers: SmartOffer[];
}

async function dbRequest<T>(path: string, options?: RequestInit): Promise<T> {
  if (!isBrowserOnline()) {
    throw new ApiError(
      'Device is offline. Changes are saved locally and can sync once back online.',
      0,
      'DEVICE_OFFLINE',
    );
  }

  let response: Response;
  try {
    const headers = await buildAuthHeaders(options?.headers);
    response = await fetch(buildApiUrl(path), {
      ...options,
      headers,
    });
  } catch {
    throw new ApiError(
      'Database service is currently unreachable. Local data remains safe.',
      0,
      'DB_UNREACHABLE',
    );
  }

  if (!response.ok) {
    let message = `Database request failed (${response.status})`;
    let code = 'DB_ERROR';
    try {
      const err = await response.json();
      if (typeof err?.detail === 'string') {
        message = err.detail;
      } else if (err?.detail?.message) {
        message = err.detail.message;
        code = err.detail.code ?? code;
      }
    } catch {
      // Keep default message.
    }
    throw new ApiError(message, response.status, code);
  }

  return (await response.json()) as T;
}

export function checkDbStatus(): Promise<DbStatus> {
  return dbRequest<DbStatus>('/api/db/status');
}

export function fetchDbState(): Promise<DbStateResponse> {
  return dbRequest<DbStateResponse>('/api/db/state');
}

export function persistSettings(patch: Partial<ShopSettings>): Promise<ShopSettings> {
  return dbRequest<ShopSettings>('/api/db/settings', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export function persistProduct(product: Product): Promise<Product> {
  return dbRequest<Product>(`/api/db/products/${encodeURIComponent(product.id)}`, {
    method: 'PUT',
    body: JSON.stringify(product),
  });
}

export function removeProductDb(productId: string): Promise<{ deleted: boolean }> {
  return dbRequest<{ deleted: boolean }>(`/api/db/products/${encodeURIComponent(productId)}`, {
    method: 'DELETE',
  });
}

export function persistCustomerCreate(
  customer: Customer,
): Promise<{ customer: Customer; created: boolean }> {
  return dbRequest<{ customer: Customer; created: boolean }>('/api/db/customers', {
    method: 'POST',
    body: JSON.stringify(customer),
  });
}

export function persistCustomerUpdate(customer: Customer): Promise<Customer> {
  return dbRequest<Customer>(`/api/db/customers/${encodeURIComponent(customer.id)}`, {
    method: 'PUT',
    body: JSON.stringify(customer),
  });
}

export function removeCustomerDb(customerId: string): Promise<{ deleted: boolean }> {
  return dbRequest<{ deleted: boolean }>(`/api/db/customers/${encodeURIComponent(customerId)}`, {
    method: 'DELETE',
  });
}

export function persistBillAtomic(payload: {
  id: string;
  customerId: string | null;
  customerName: string;
  customerPhone?: string;
  items: BillItem[];
  discount: number;
  amountPaid: number;
  paymentMode: PaymentMode;
  source: Bill['source'];
  rawCommand?: string;
  language: LangCode;
}): Promise<{
  bill: Bill;
  customerStatus: 'created' | 'matched' | 'walk_in';
  customer: Customer | null;
  ledgerEntry: LedgerEntry | null;
  nextBillNumber: number;
}> {
  return dbRequest('/api/db/bills', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function persistLedgerEntry(payload: {
  id: string;
  customerId: string;
  entryType: LedgerEntry['type'];
  amount: number;
  paymentMode?: 'cash' | 'upi' | 'bank';
  note: string;
}): Promise<{
  entry: LedgerEntry;
  duplicate: boolean;
  remainingBalance: number;
}> {
  return dbRequest('/api/db/ledger', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function persistOffers(
  offers: SmartOffer[],
  language: LangCode,
): Promise<{ offers: SmartOffer[] }> {
  return dbRequest<{ offers: SmartOffer[] }>('/api/db/offers', {
    method: 'POST',
    body: JSON.stringify({ language, offers }),
  });
}

export function persistOfferReview(offerId: string, reviewed: boolean): Promise<SmartOffer> {
  return dbRequest<SmartOffer>(`/api/db/offers/${encodeURIComponent(offerId)}/review`, {
    method: 'PATCH',
    body: JSON.stringify({ reviewed }),
  });
}

export function persistOfferSendLog(log: OfferSendLog): Promise<OfferSendLog> {
  return dbRequest<OfferSendLog>(`/api/db/offer-logs/${encodeURIComponent(log.id)}`, {
    method: 'PUT',
    body: JSON.stringify(log),
  });
}

/** Strictly insert-only migration: never deletes or overwrites existing Supabase rows. */
export function migrateLocalSnapshot(state: ShopState): Promise<DbMigrateResult> {
  return dbRequest<DbMigrateResult>('/api/db/migrate', {
    method: 'POST',
    body: JSON.stringify({
      settings: state.settings,
      nextBillNumber: state.nextBillNumber,
      products: state.products,
      customers: state.customers,
      bills: state.bills,
      ledger: state.ledger,
      offerSendLogs: state.offerSendLogs ?? [],
      savedOffers: state.savedOffers ?? [],
    }),
  });
}
