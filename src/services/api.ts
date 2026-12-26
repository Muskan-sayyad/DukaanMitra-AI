import type {
  AiHealthStatus,
  AskShopResponse,
  ChatMessage,
  Customer,
  LangCode,
  LedgerEntry,
  ParsedBillDraft,
  Product,
  ShopState,
  SuggestOffersResponse,
} from '../types/domain';
import { buildApiUrl } from '../config/api';
import { buildAuthHeaders } from '../lib/supabase';
import { buildShopContextForAI, getCustomerBalance } from '../store/calculations';
import { isBrowserOnline, OFFLINE_AI_MESSAGE } from '../utils/connectivity';
import {
  buildCustomerOfferSummaries,
  getFastSellingProducts,
  getSlowMovingProducts,
} from '../utils/offerIntelligence';

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code = 'API_ERROR') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  if (!isBrowserOnline()) {
    throw new ApiError(OFFLINE_AI_MESSAGE, 0, 'DEVICE_OFFLINE');
  }

  let response: Response;
  try {
    const headers = await buildAuthHeaders(options?.headers);
    response = await fetch(buildApiUrl(url), {
      ...options,
      headers,
    });
  } catch {
    throw new ApiError(
      'Cannot reach the AI backend service. Please verify the backend is running and accessible, then try again.',
      0,
      'BACKEND_OFFLINE',
    );
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code = 'API_ERROR';
    try {
      const err = await response.json();
      if (typeof err?.detail === 'string') {
        message = err.detail;
      } else if (err?.detail?.message) {
        message = err.detail.message;
        code = err.detail.code ?? code;
      }
    } catch {
      // Keep default message if body is not JSON.
    }
    throw new ApiError(message, response.status, code);
  }

  return (await response.json()) as T;
}

export async function checkAiHealth(): Promise<AiHealthStatus> {
  return requestJson<AiHealthStatus>('/api/health');
}

export async function parseBillWithAI(params: {
  transcript: string;
  language: LangCode;
  products: Product[];
  customers: Customer[];
  ledger: LedgerEntry[];
}): Promise<ParsedBillDraft> {
  return requestJson<ParsedBillDraft>('/api/ai/parse-bill', {
    method: 'POST',
    body: JSON.stringify({
      transcript: params.transcript,
      language: params.language,
      products: params.products.map((p) => ({
        id: p.id,
        name: p.name,
        aliases: p.aliases,
        category: p.category,
        unit: p.unit,
        costPrice: p.costPrice,
        sellingPrice: p.sellingPrice,
        stock: p.stock,
        lowStockThreshold: p.lowStockThreshold,
        unitsSold30d: p.unitsSold30d,
      })),
      customers: params.customers.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        preferredLanguage: c.preferredLanguage,
        balance: getCustomerBalance(c.id, params.ledger),
      })),
    }),
  });
}

export async function suggestOffersWithAI(params: {
  state: ShopState;
  language: LangCode;
}): Promise<SuggestOffersResponse> {
  const { state, language } = params;
  const topNames = getFastSellingProducts(state.products, 4).map((p) => p.name);
  const slowNames = getSlowMovingProducts(state.products, 4).map((p) => p.name);
  const customers = buildCustomerOfferSummaries(state);
  const avgBill =
    state.bills.length > 0
      ? state.bills.reduce((s, b) => s + b.total, 0) / state.bills.length
      : 0;

  return requestJson<SuggestOffersResponse>('/api/ai/suggest-offers', {
    method: 'POST',
    body: JSON.stringify({
      shopName: state.settings.shopName,
      language,
      products: state.products.map((p) => ({
        id: p.id,
        name: p.name,
        aliases: p.aliases,
        category: p.category,
        unit: p.unit,
        costPrice: p.costPrice,
        sellingPrice: p.sellingPrice,
        stock: p.stock,
        lowStockThreshold: p.lowStockThreshold,
        unitsSold30d: p.unitsSold30d,
      })),
      customers,
      topSellingProductNames: topNames,
      slowMovingProductNames: slowNames,
      averageBillValue: Math.round(avgBill),
    }),
  });
}

export async function askShopAI(params: {
  question: string;
  language: LangCode;
  state: ShopState;
  history: ChatMessage[];
}): Promise<AskShopResponse> {
  const shopContext = buildShopContextForAI(params.state);
  const history = params.history
    .filter((m) => !m.isError)
    .slice(-10)
    .map((m) => ({ role: m.role, content: m.content }));

  return requestJson<AskShopResponse>('/api/ai/ask', {
    method: 'POST',
    body: JSON.stringify({
      question: params.question,
      language: params.language,
      shopContext,
      history,
    }),
  });
}

export async function generateReminderWithAI(params: {
  shopName: string;
  upiId: string;
  customerName: string;
  balance: number;
  overdueDays: number;
  recentItems: string[];
  language: LangCode;
  tone: 'polite' | 'friendly' | 'firm';
}): Promise<{ message: string; language: LangCode; tone: string }> {
  return requestJson<{ message: string; language: LangCode; tone: string }>('/api/ai/reminder', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}
