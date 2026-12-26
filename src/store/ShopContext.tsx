import React, { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState } from 'react';
import { createSeedState } from '../data/seedData';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { checkAiHealth } from '../services/api';
import {
  replayLastAsync as replayLastSpeechAsync,
  speakAsync,
  stop as stopSpeech,
  type TtsAnnouncement,
  type TtsLangInput,
  type TtsSpeakResult,
} from '../services/ttsService';
import {
  appendUniqueAlert,
  buildPaymentAlert,
  markAnnouncementIfNew,
  resolvePaymentAnnouncementLanguage,
  type PaymentAlert,
} from '../services/paymentAlerts';
import { isBrowserOnline } from '../utils/connectivity';
import {
  findMatchingCustomer,
  isWalkInName,
  normalizePhone,
} from '../utils/customerMatcher';
import { getCustomerBalance, roundMoney } from './calculations';
import { clearShopState, loadShopState, saveShopState } from './persistence';
import type {
  AiHealthStatus,
  Bill,
  BillItem,
  Customer,
  LangCode,
  LedgerEntry,
  OfferSendLog,
  PaymentMode,
  Product,
  ShopSettings,
  ShopState,
} from '../types/domain';

export interface CreateBillPayload {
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
}

export interface CreateBillResult {
  customerId: string | null;
  customerName: string;
  status: 'created' | 'matched' | 'walk_in';
  matchedBy?: 'id' | 'phone' | 'name';
}

export interface RecordLedgerResult {
  saved: boolean;
  entryId?: string;
  paymentAlert?: PaymentAlert | null;
  spoken?: boolean;
}

export type ShopAction =
  | { type: 'UPDATE_SETTINGS'; payload: Partial<ShopSettings> }
  | { type: 'ADD_PRODUCT'; payload: Product }
  | { type: 'UPDATE_PRODUCT'; payload: Product }
  | { type: 'DELETE_PRODUCT'; payload: string }
  | { type: 'ADD_CUSTOMER'; payload: Customer }
  | { type: 'UPDATE_CUSTOMER'; payload: Customer }
  | { type: 'DELETE_CUSTOMER'; payload: string }
  | { type: 'CREATE_BILL'; payload: CreateBillPayload }
  | {
      type: 'RECORD_LEDGER_ENTRY';
      payload: {
        id?: string;
        customerId: string;
        entryType: LedgerEntry['type'];
        amount: number;
        paymentMode?: 'cash' | 'upi' | 'bank';
        note: string;
      };
    }
  | { type: 'UPSERT_OFFER_SEND_LOG'; payload: OfferSendLog }
  | { type: 'IMPORT_STATE'; payload: ShopState }
  | { type: 'RESET_DEMO' };

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function shopReducer(state: ShopState, action: ShopAction): ShopState {
  switch (action.type) {
    case 'UPDATE_SETTINGS':
      return {
        ...state,
        settings: { ...state.settings, ...action.payload },
      };

    case 'ADD_PRODUCT':
      return { ...state, products: [action.payload, ...state.products] };

    case 'UPDATE_PRODUCT':
      return {
        ...state,
        products: state.products.map((p) => (p.id === action.payload.id ? action.payload : p)),
      };

    case 'DELETE_PRODUCT':
      return {
        ...state,
        products: state.products.filter((p) => p.id !== action.payload),
      };

    case 'ADD_CUSTOMER': {
      // Prevent duplicate customers by exact normalized phone or full name.
      const existing = findMatchingCustomer(state.customers, {
        name: action.payload.name,
        phone: action.payload.phone,
      });
      if (existing) {
        return state;
      }
      const normalizedPhone = normalizePhone(action.payload.phone);
      const safeCustomer: Customer = {
        ...action.payload,
        name: action.payload.name.trim(),
        phone: normalizedPhone,
      };
      return { ...state, customers: [safeCustomer, ...state.customers] };
    }

    case 'UPDATE_CUSTOMER':
      return {
        ...state,
        customers: state.customers.map((c) => (c.id === action.payload.id ? action.payload : c)),
      };

    case 'DELETE_CUSTOMER':
      return {
        ...state,
        customers: state.customers.filter((c) => c.id !== action.payload),
        ledger: state.ledger.filter((l) => l.customerId !== action.payload),
      };

    case 'CREATE_BILL': {
      const {
        customerId,
        customerName,
        customerPhone,
        items,
        discount,
        amountPaid,
        paymentMode,
        source,
        rawCommand,
        language,
      } = action.payload;

      const subtotal = roundMoney(items.reduce((s, item) => s + item.lineTotal, 0));
      const totalCost = roundMoney(items.reduce((s, item) => s + item.unitCost * item.quantity, 0));
      const safeDiscount = Math.min(subtotal, Math.max(0, roundMoney(discount)));
      const total = roundMoney(subtotal - safeDiscount);
      const safePaid = Math.min(total, Math.max(0, roundMoney(amountPaid)));
      const creditAmount = roundMoney(Math.max(0, total - safePaid));
      const now = new Date().toISOString();
      const billId = uid('bill');
      const billNumber = `DM-${state.nextBillNumber}`;
      const normalizedPhone = normalizePhone(customerPhone);

      // 1. Match existing customer first; auto-register only if non-walk-in and unmatched.
      let updatedCustomers = state.customers;
      let resolvedCustomerId: string | null = null;
      let resolvedCustomerName = 'Walk-in Customer';

      const existingMatch = findMatchingCustomer(state.customers, {
        customerId,
        name: customerName,
        phone: normalizedPhone,
      });

      if (existingMatch) {
        resolvedCustomerId = existingMatch.customer.id;
        resolvedCustomerName = existingMatch.customer.name;
        // If matched customer had no phone yet and a valid 10-digit phone was provided, save it.
        if (!normalizePhone(existingMatch.customer.phone) && normalizedPhone) {
          updatedCustomers = state.customers.map((c) =>
            c.id === existingMatch.customer.id ? { ...c, phone: normalizedPhone } : c,
          );
        }
      } else if (!isWalkInName(customerName)) {
        const newCustomer: Customer = {
          id: uid('cust'),
          name: customerName.trim(),
          phone: normalizedPhone,
          preferredLanguage: language,
          creditLimit: 3000,
          notes: `Auto-registered from bill ${billNumber}`,
          createdAt: now,
        };
        resolvedCustomerId = newCustomer.id;
        resolvedCustomerName = newCustomer.name;
        updatedCustomers = [newCustomer, ...state.customers];
      }

      const newBill: Bill = {
        id: billId,
        billNumber,
        customerId: resolvedCustomerId,
        customerName: resolvedCustomerName,
        items,
        discount: safeDiscount,
        subtotal,
        total,
        totalCost,
        totalProfit: roundMoney(total - totalCost),
        amountPaid: safePaid,
        creditAmount,
        paymentMode,
        source,
        rawCommand,
        language,
        createdAt: now,
      };

      // 2. Deduct inventory stock & increment 30-day sales counter
      const updatedProducts = state.products.map((product) => {
        const soldQty = items
          .filter((item) => item.productId === product.id)
          .reduce((sum, item) => sum + item.quantity, 0);
        if (soldQty <= 0) return product;
        return {
          ...product,
          stock: roundMoney(Math.max(0, product.stock - soldQty)),
          unitsSold30d: roundMoney(product.unitsSold30d + soldQty),
        };
      });

      // 3. Automatically record credit in customer ledger ONLY when balance remains unpaid
      const updatedLedger = [...state.ledger];
      if (resolvedCustomerId && creditAmount > 0) {
        updatedLedger.unshift({
          id: uid('led'),
          customerId: resolvedCustomerId,
          type: 'credit',
          amount: creditAmount,
          billId,
          note: `Credit from bill ${billNumber}`,
          createdAt: now,
        });
      }

      return {
        ...state,
        customers: updatedCustomers,
        products: updatedProducts,
        bills: [newBill, ...state.bills],
        ledger: updatedLedger,
        nextBillNumber: state.nextBillNumber + 1,
      };
    }

    case 'RECORD_LEDGER_ENTRY': {
      const amount = roundMoney(Math.max(0, action.payload.amount));
      if (!Number.isFinite(amount) || amount <= 0) return state;
      const entryId = action.payload.id || uid('led');
      if (state.ledger.some((existing) => existing.id === entryId)) {
        return state;
      }
      const entry: LedgerEntry = {
        id: entryId,
        customerId: action.payload.customerId,
        type: action.payload.entryType,
        amount,
        paymentMode: action.payload.paymentMode,
        note:
          action.payload.note.trim() ||
          (action.payload.entryType === 'payment' ? 'Payment received' : 'Manual credit added'),
        createdAt: new Date().toISOString(),
      };
      return {
        ...state,
        ledger: [entry, ...state.ledger],
      };
    }

    case 'UPSERT_OFFER_SEND_LOG': {
      // Strictly preserve allowed verifiable statuses ('prepared' | 'whatsapp_opened')
      const incoming = action.payload;
      if (incoming.status !== 'prepared' && incoming.status !== 'whatsapp_opened') {
        return state;
      }
      const existingLogs = state.offerSendLogs ?? [];
      const exists = existingLogs.some((item) => item.id === incoming.id);
      const nextLogs = exists
        ? existingLogs.map((item) => (item.id === incoming.id ? incoming : item))
        : [incoming, ...existingLogs];
      return {
        ...state,
        offerSendLogs: nextLogs.slice(0, 100),
      };
    }

    case 'IMPORT_STATE':
      return action.payload;

    case 'RESET_DEMO':
      clearShopState();
      return createSeedState();

    default:
      return state;
  }
}

interface ShopContextValue {
  state: ShopState;
  lang: LangCode;
  setLang: (lang: LangCode) => void;
  isOnline: boolean;
  aiHealth: AiHealthStatus | null;
  aiChecking: boolean;
  refreshAiHealth: () => Promise<void>;
  voiceFeedbackEnabled: boolean;
  lastAnnouncement: TtsAnnouncement | null;
  announceSuccess: (text: string, langOverride?: TtsLangInput) => TtsSpeakResult;
  announceSuccessAsync: (text: string, langOverride?: TtsLangInput) => Promise<TtsSpeakResult>;
  replayLastAnnouncement: () => TtsSpeakResult;
  stopAnnouncement: () => void;
  paymentNotifications: PaymentAlert[];
  paymentNotificationHistory: PaymentAlert[];
  dismissPaymentNotification: (id: string) => void;
  replayPaymentNotification: (alert: PaymentAlert) => TtsSpeakResult;
  clearPaymentNotificationHistory: () => void;
  updateSettings: (patch: Partial<ShopSettings>) => void;
  addProduct: (product: Omit<Product, 'id'>) => void;
  updateProduct: (product: Product) => void;
  deleteProduct: (id: string) => void;
  addCustomer: (customer: Omit<Customer, 'id' | 'createdAt'>) => Customer;
  updateCustomer: (customer: Customer) => void;
  deleteCustomer: (id: string) => void;
  createBill: (payload: CreateBillPayload) => CreateBillResult;
  recordLedgerEntry: (payload: {
    customerId: string;
    entryType: LedgerEntry['type'];
    amount: number;
    paymentMode?: 'cash' | 'upi' | 'bank';
    note: string;
    announcementLanguage?: LangCode;
    useCustomerLanguage?: boolean;
  }) => RecordLedgerResult;
  recordOfferPrepared: (params: {
    offerId: string;
    offerTitle: string;
    customerId: string;
    customerName: string;
    phone: string;
    language: LangCode;
    message: string;
  }) => OfferSendLog;
  markOfferWhatsAppOpened: (log: OfferSendLog, finalMessage?: string) => OfferSendLog;
  importState: (newState: ShopState) => void;
  resetDemo: () => void;
}

const ShopContext = createContext<ShopContextValue | null>(null);

export const ShopProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(shopReducer, undefined, loadShopState);
  const isOnline = useOnlineStatus();
  const [aiHealth, setAiHealth] = useState<AiHealthStatus | null>(null);
  const [aiChecking, setAiChecking] = useState<boolean>(isOnline);
  const [lastAnnouncement, setLastAnnouncement] = useState<TtsAnnouncement | null>(null);
  // Session-only payment alerts: never persisted or replayed on page refresh.
  const [paymentNotifications, setPaymentNotifications] = useState<PaymentAlert[]>([]);
  const [paymentNotificationHistory, setPaymentNotificationHistory] = useState<PaymentAlert[]>([]);
  const announcedEntryIdsRef = useRef<Set<string>>(new Set());
  const dismissTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const timers = dismissTimersRef.current;
    return () => {
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const dismissPaymentNotification = useCallback((id: string) => {
    const timer = dismissTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      dismissTimersRef.current.delete(id);
    }
    setPaymentNotifications((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushPaymentNotification = useCallback(
    (alert: PaymentAlert) => {
      setPaymentNotifications((prev) => appendUniqueAlert(prev, alert, 4));
      setPaymentNotificationHistory((prev) => appendUniqueAlert(prev, alert, 20));
      const existingTimer = dismissTimersRef.current.get(alert.id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }
      // Visible for 9 seconds so the shopkeeper can comfortably read it (or dismiss early).
      const timerId = window.setTimeout(() => {
        dismissTimersRef.current.delete(alert.id);
        setPaymentNotifications((prev) => prev.filter((item) => item.id !== alert.id));
      }, 9000);
      dismissTimersRef.current.set(alert.id, timerId);
    },
    [],
  );

  const clearPaymentNotificationHistory = useCallback(() => {
    setPaymentNotificationHistory([]);
  }, []);

  // Default to ON when missing in older localStorage records.
  const voiceFeedbackEnabled = state.settings.voiceFeedbackEnabled ?? true;

  useEffect(() => {
    saveShopState(state);
  }, [state]);

  useEffect(() => {
    if (!voiceFeedbackEnabled) {
      stopSpeech();
    }
  }, [voiceFeedbackEnabled]);

  const announceSuccessAsync = useCallback(
    async (text: string, langOverride?: TtsLangInput): Promise<TtsSpeakResult> => {
      const targetLang = langOverride ?? state.settings.defaultLanguage;
      const result = await speakAsync(text, {
        lang: targetLang,
        enabled: voiceFeedbackEnabled,
        isError: false,
      });
      if (result.spoken) {
        setLastAnnouncement({
          text: text.trim(),
          locale: result.locale,
          timestamp: new Date().toISOString(),
        });
      }
      return result;
    },
    [state.settings.defaultLanguage, voiceFeedbackEnabled],
  );

  const announceSuccess = useCallback(
    (text: string, langOverride?: TtsLangInput): TtsSpeakResult => {
      const targetLang = langOverride ?? state.settings.defaultLanguage;
      const locale =
        targetLang === 'te-IN' || targetLang === 'hi-IN' || targetLang === 'en-IN'
          ? targetLang
          : targetLang === 'te'
            ? 'te-IN'
            : targetLang === 'hi'
              ? 'hi-IN'
              : 'en-IN';
      if (!voiceFeedbackEnabled) {
        return { spoken: false, reason: 'muted', locale, voiceName: null };
      }
      // Route through speakAsync so Telugu automatically falls back to Sarvam AI when needed.
      void announceSuccessAsync(text, targetLang);
      return { spoken: true, locale, voiceName: null };
    },
    [announceSuccessAsync, state.settings.defaultLanguage, voiceFeedbackEnabled],
  );

  const replayLastAnnouncement = useCallback((): TtsSpeakResult => {
    if (!voiceFeedbackEnabled) {
      return { spoken: false, reason: 'muted', locale: 'en-IN', voiceName: null };
    }
    void replayLastSpeechAsync({ enabled: true });
    return {
      spoken: Boolean(lastAnnouncement),
      reason: lastAnnouncement ? undefined : 'empty',
      locale: lastAnnouncement?.locale ?? 'en-IN',
      voiceName: null,
    };
  }, [lastAnnouncement, voiceFeedbackEnabled]);

  const stopAnnouncement = useCallback(() => {
    stopSpeech();
  }, []);

  const refreshAiHealth = useCallback(async () => {
    if (!isBrowserOnline()) {
      setAiHealth(null);
      setAiChecking(false);
      return;
    }
    setAiChecking(true);
    try {
      const status = await checkAiHealth();
      setAiHealth(status);
    } catch {
      setAiHealth(null);
    } finally {
      setAiChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!isOnline) {
      setAiHealth(null);
      setAiChecking(false);
      return;
    }
    void refreshAiHealth();
  }, [isOnline, refreshAiHealth]);

  const setLang = (lang: LangCode) => {
    const voiceMap: Record<LangCode, ShopSettings['voiceLanguage']> = {
      en: 'en-IN',
      hi: 'hi-IN',
      te: 'te-IN',
    };
    dispatch({
      type: 'UPDATE_SETTINGS',
      payload: { defaultLanguage: lang, voiceLanguage: voiceMap[lang] },
    });
  };

  const replayPaymentNotification = useCallback(
    (alert: PaymentAlert): TtsSpeakResult => {
      void speakAsync(alert.speechText, {
        lang: alert.language,
        enabled: voiceFeedbackEnabled,
        isError: false,
      });
      return {
        spoken: voiceFeedbackEnabled,
        reason: voiceFeedbackEnabled ? undefined : 'muted',
        locale:
          alert.language === 'te' ? 'te-IN' : alert.language === 'hi' ? 'hi-IN' : 'en-IN',
        voiceName: null,
      };
    },
    [voiceFeedbackEnabled],
  );

  const value: ShopContextValue = {
    state,
    lang: state.settings.defaultLanguage,
    setLang,
    isOnline,
    aiHealth,
    aiChecking,
    refreshAiHealth,
    voiceFeedbackEnabled,
    lastAnnouncement,
    announceSuccess,
    announceSuccessAsync,
    replayLastAnnouncement,
    stopAnnouncement,
    paymentNotifications,
    paymentNotificationHistory,
    dismissPaymentNotification,
    replayPaymentNotification,
    clearPaymentNotificationHistory,
    updateSettings: (patch) => dispatch({ type: 'UPDATE_SETTINGS', payload: patch }),
    addProduct: (product) =>
      dispatch({ type: 'ADD_PRODUCT', payload: { ...product, id: uid('prod') } }),
    updateProduct: (product) => dispatch({ type: 'UPDATE_PRODUCT', payload: product }),
    deleteProduct: (id) => dispatch({ type: 'DELETE_PRODUCT', payload: id }),
    addCustomer: (customer) => {
      const existing = findMatchingCustomer(state.customers, {
        name: customer.name,
        phone: customer.phone,
      });
      if (existing) {
        return existing.customer;
      }
      const created: Customer = {
        ...customer,
        id: uid('cust'),
        name: customer.name.trim(),
        phone: normalizePhone(customer.phone),
        createdAt: new Date().toISOString(),
      };
      dispatch({ type: 'ADD_CUSTOMER', payload: created });
      return created;
    },
    updateCustomer: (customer) => dispatch({ type: 'UPDATE_CUSTOMER', payload: customer }),
    deleteCustomer: (id) => dispatch({ type: 'DELETE_CUSTOMER', payload: id }),
    createBill: (payload) => {
      const normalizedPhone = normalizePhone(payload.customerPhone);
      const match = findMatchingCustomer(state.customers, {
        customerId: payload.customerId,
        name: payload.customerName,
        phone: normalizedPhone,
      });

      let result: CreateBillResult;
      if (match) {
        result = {
          customerId: match.customer.id,
          customerName: match.customer.name,
          status: 'matched',
          matchedBy: match.matchedBy,
        };
      } else if (!isWalkInName(payload.customerName)) {
        result = {
          customerId: null,
          customerName: payload.customerName.trim(),
          status: 'created',
        };
      } else {
        result = {
          customerId: null,
          customerName: 'Walk-in Customer',
          status: 'walk_in',
        };
      }

      dispatch({ type: 'CREATE_BILL', payload });
      return result;
    },
    recordLedgerEntry: (payload): RecordLedgerResult => {
      const safeAmount = roundMoney(payload.amount);
      if (!Number.isFinite(safeAmount) || safeAmount <= 0) {
        return { saved: false, paymentAlert: null, spoken: false };
      }

      const customer = state.customers.find((c) => c.id === payload.customerId);
      if (!customer) {
        return { saved: false, paymentAlert: null, spoken: false };
      }

      const previousBalance = getCustomerBalance(customer.id, state.ledger);
      const entryId = uid('led');

      dispatch({
        type: 'RECORD_LEDGER_ENTRY',
        payload: { ...payload, id: entryId, amount: safeAmount },
      });

      if (payload.entryType !== 'payment') {
        return { saved: true, entryId, paymentAlert: null, spoken: false };
      }

      // Resolve announcement language: explicit override -> customer preferred (if enabled) -> Settings default.
      const announcementLang = resolvePaymentAnnouncementLanguage({
        shopLanguage: state.settings.defaultLanguage,
        customerLanguage: customer.preferredLanguage,
        explicitLanguage: payload.announcementLanguage,
        useCustomerLanguage: payload.useCustomerLanguage,
      });

      const alert = buildPaymentAlert({
        id: entryId,
        customerId: customer.id,
        customerName: customer.name,
        previousBalance,
        paymentAmount: safeAmount,
        paymentMode: payload.paymentMode,
        language: announcementLang,
      });

      if (!alert) {
        return { saved: true, entryId, paymentAlert: null, spoken: false };
      }

      let spoken = false;
      if (markAnnouncementIfNew(announcedEntryIdsRef.current, entryId)) {
        pushPaymentNotification(alert);
        if (voiceFeedbackEnabled) {
          spoken = true;
          setLastAnnouncement({
            text: alert.speechText,
            locale:
              alert.language === 'te' ? 'te-IN' : alert.language === 'hi' ? 'hi-IN' : 'en-IN',
            timestamp: new Date().toISOString(),
          });
          // Async voice loading guarantees Telugu/Hindi voices are picked after voiceschanged fires.
          void speakAsync(alert.speechText, {
            lang: alert.language,
            enabled: true,
            isError: false,
          });
        }
      }

      return { saved: true, entryId, paymentAlert: alert, spoken };
    },
    recordOfferPrepared: (params): OfferSendLog => {
      const log: OfferSendLog = {
        id: uid('offerlog'),
        offerId: params.offerId,
        offerTitle: params.offerTitle,
        customerId: params.customerId,
        customerName: params.customerName,
        phone: normalizePhone(params.phone),
        language: params.language,
        message: params.message.trim(),
        status: 'prepared',
        preparedAt: new Date().toISOString(),
      };
      dispatch({ type: 'UPSERT_OFFER_SEND_LOG', payload: log });
      return log;
    },
    markOfferWhatsAppOpened: (log, finalMessage): OfferSendLog => {
      const updated: OfferSendLog = {
        ...log,
        message: (finalMessage ?? log.message).trim(),
        status: 'whatsapp_opened',
        openedAt: new Date().toISOString(),
      };
      dispatch({ type: 'UPSERT_OFFER_SEND_LOG', payload: updated });
      return updated;
    },
    importState: (newState) => dispatch({ type: 'IMPORT_STATE', payload: newState }),
    resetDemo: () => dispatch({ type: 'RESET_DEMO' }),
  };

  return <ShopContext.Provider value={value}>{children}</ShopContext.Provider>;
};

export function useShop(): ShopContextValue {
  const ctx = useContext(ShopContext);
  if (!ctx) {
    throw new Error('useShop must be used inside ShopProvider');
  }
  return ctx;
}
