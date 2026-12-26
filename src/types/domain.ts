export type LangCode = 'en' | 'hi' | 'te';

export type VoiceLangCode = 'en-IN' | 'hi-IN' | 'te-IN';

export type PaymentMode = 'cash' | 'upi' | 'credit' | 'split';

export type ProductUnit =
  | 'kg'
  | 'g'
  | 'L'
  | 'ml'
  | 'packet'
  | 'piece'
  | 'bottle'
  | 'box'
  | 'dozen';

export interface Product {
  id: string;
  name: string;
  /** Telugu, Hindi & transliterated aliases so voice billing matches accurately */
  aliases: string[];
  category: string;
  unit: ProductUnit;
  costPrice: number;
  sellingPrice: number;
  stock: number;
  lowStockThreshold: number;
  unitsSold30d: number;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  preferredLanguage: LangCode;
  address?: string;
  creditLimit: number;
  notes?: string;
  createdAt: string;
}

export interface BillItem {
  productId: string;
  productName: string;
  unit: ProductUnit | string;
  quantity: number;
  unitCost: number;
  unitPrice: number;
  lineTotal: number;
  lineProfit: number;
}

export interface Bill {
  id: string;
  billNumber: string;
  customerId: string | null;
  customerName: string;
  items: BillItem[];
  discount: number;
  subtotal: number;
  total: number;
  totalCost: number;
  totalProfit: number;
  amountPaid: number;
  creditAmount: number;
  paymentMode: PaymentMode;
  source: 'voice' | 'ai_text' | 'manual';
  rawCommand?: string;
  language: LangCode;
  createdAt: string;
}

export type LedgerEntryType = 'credit' | 'payment';

export interface LedgerEntry {
  id: string;
  customerId: string;
  type: LedgerEntryType;
  amount: number;
  paymentMode?: 'cash' | 'upi' | 'bank';
  billId?: string;
  note: string;
  createdAt: string;
}

export interface ShopSettings {
  shopName: string;
  ownerName: string;
  phone: string;
  address: string;
  upiId: string;
  defaultLanguage: LangCode;
  voiceLanguage: VoiceLangCode;
  /** Defaults to true for backward compatibility with older localStorage records */
  voiceFeedbackEnabled?: boolean;
}

export interface ShopState {
  settings: ShopSettings;
  products: Product[];
  customers: Customer[];
  bills: Bill[];
  ledger: LedgerEntry[];
  nextBillNumber: number;
  /** Optional for backward compatibility with older localStorage backups */
  offerSendLogs?: OfferSendLog[];
  /** Optional persisted AI smart offers (stored in Supabase 'offers' table) */
  savedOffers?: SmartOffer[];
}

export interface DbStatus {
  provider: string;
  configured: boolean;
  connected: boolean;
  message: string;
}

export interface DbMigrateResult {
  inserted: Record<string, number>;
  skipped: Record<string, number>;
  counts: Record<string, number>;
}

/* ---------- AI API Response Types ---------- */

export interface AiHealthStatus {
  status: string;
  provider: string;
  model: string;
  aiConfigured: boolean;
  geminiReachable?: boolean;
  aiAvailable?: boolean;
  statusMessage?: string;
}

export interface ParsedBillItem {
  productId: string;
  productName: string;
  spokenName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  unitCost: number;
  confidence: 'high' | 'medium' | 'low';
  note?: string;
  matched: boolean;
}

export interface ParsedBillDraft {
  customerName: string;
  matchedCustomerId: string;
  paymentMode: PaymentMode;
  amountPaid: number;
  summary: string;
  warnings: string[];
  items: ParsedBillItem[];
}

export type OfferCategory =
  | 'payment_recovery'
  | 'loyalty'
  | 'personalized'
  | 'slow_moving'
  | 'festival'
  | 'repeat_purchase'
  | 'combo'
  | 'bulk'
  | 'clearance';

export interface FrequentProductSummary {
  productId: string;
  productName: string;
  totalQty: number;
  purchaseCount: number;
}

/**
 * Privacy-minimal customer summary sent to the offer engine.
 * Phone numbers, addresses, and notes are intentionally excluded from AI requests.
 */
export interface CustomerOfferSummary {
  id: string;
  name: string;
  preferredLanguage: LangCode;
  outstandingBalance: number;
  overdueDays: number;
  totalSpending: number;
  purchaseCount: number;
  lastPurchaseDate: string | null;
  frequentlyPurchasedProducts: FrequentProductSummary[];
  hasPhone: boolean;
}

export interface OfferItem {
  productId: string;
  productName: string;
  quantity: number;
  unit: string;
  sellingPrice: number;
  costPrice: number;
}

export interface SmartOffer {
  id: string;
  title: string;
  type: OfferCategory | string;
  items: OfferItem[];
  originalTotal: number;
  offerPrice: number;
  discountAmount: number;
  discountPct: number;
  unitCostTotal: number;
  estimatedProfit: number;
  profitMarginPct: number;
  reasoning: string;
  targetAudience: string;
  promoMessage: string;
  targetCustomerIds?: string[];
  targetCustomerNames?: string[];
  validityDays?: number;
  validUntil?: string;
  estimatedBusinessBenefit?: string;
  profitSafetyStatus?: 'verified_safe' | 'price_adjusted';
  stockAvailable?: boolean;
  maxBundlesInStock?: number;
  safetyNotes?: string[];
  language?: LangCode;
  reviewed?: boolean;
  createdAt?: string;
}

export interface SuggestOffersResponse {
  strategySummary: string;
  offers: SmartOffer[];
  rejectedCount?: number;
}

/**
 * Click-to-chat WhatsApp links cannot verify delivery or read receipts.
 * Never mark an offer as 'delivered' or 'read' without an official WhatsApp Business API.
 */
export type OfferSendStatus = 'prepared' | 'whatsapp_opened';

export interface OfferSendLog {
  id: string;
  offerId: string;
  offerTitle: string;
  customerId: string;
  customerName: string;
  phone: string;
  language: LangCode;
  message: string;
  status: OfferSendStatus;
  preparedAt: string;
  openedAt?: string;
}

export interface AskShopResponse {
  answer: string;
  highlights: string[];
  followUps: string[];
  detectedLanguage?: LangCode;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  language?: LangCode;
  highlights?: string[];
  followUps?: string[];
  createdAt: string;
  isError?: boolean;
}

export type AppPage =
  | 'dashboard'
  | 'voice-bill'
  | 'customers'
  | 'reminders'
  | 'offers'
  | 'ask-ai'
  | 'inventory'
  | 'settings';
