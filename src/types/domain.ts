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
}

export interface ShopState {
  settings: ShopSettings;
  products: Product[];
  customers: Customer[];
  bills: Bill[];
  ledger: LedgerEntry[];
  nextBillNumber: number;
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
  type: 'combo' | 'bulk' | 'clearance' | 'festival' | string;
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
}

export interface SuggestOffersResponse {
  strategySummary: string;
  offers: SmartOffer[];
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
