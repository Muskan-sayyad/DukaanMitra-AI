import React, { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState } from 'react';
import { createSeedState } from '../data/seedData';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { checkAiHealth } from '../services/api';
import {
  checkDbStatus,
  fetchDbState,
  migrateLocalSnapshot,
  persistBillAtomic,
  persistCustomerCreate,
  persistCustomerUpdate,
  persistLedgerEntry,
  persistOfferReview,
  persistOffers,
  persistOfferSendLog,
  persistProduct,
  persistSettings,
  removeCustomerDb,
  removeProductDb,
} from '../services/dbApi';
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
import {
  clearShopState,
  hasSavedLocalState,
  loadShopState,
  mergeRemoteWithUnsyncedLocal,
  saveLocalBackupIfAbsent,
  saveShopState,
  type UnsyncedBreakdown,
} from './persistence';
import {
  enqueuePendingWrite,
  flushPendingWrites,
  type PendingDbWrite,
} from './pendingWriteQueue';
import type {
  AiHealthStatus,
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

export interface CreateBillPayload {
  id?: string;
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
  | { type: 'SET_SAVED_OFFERS'; payload: SmartOffer[] }
  | { type: 'SET_OFFER_REVIEWED'; payload: { id: string; reviewed: boolean } }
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
      const billId = action.payload.id || uid('bill');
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

    case 'SET_SAVED_OFFERS':
      return { ...state, savedOffers: action.payload };

    case 'SET_OFFER_REVIEWED':
      return {
        ...state,
        savedOffers: (state.savedOffers ?? []).map((offer) =>
          offer.id === action.payload.id ? { ...offer, reviewed: action.payload.reviewed } : offer,
        ),
      };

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
  dbStatus: DbStatus | null;
  dbSyncing: boolean;
  dbSyncError: string;
  dbNeedsMigration: boolean;
  dbLocalPendingCount: number;
  dbPendingBreakdown: UnsyncedBreakdown | null;
  dbLastSyncedAt: string | null;
  refreshDbState: () => Promise<void>;
  migrateLocalToDb: () => Promise<DbMigrateResult>;
  saveGeneratedOffers: (offers: SmartOffer[], language: LangCode) => Promise<void>;
  setOfferReviewed: (offerId: string, reviewed: boolean) => void;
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

export const ShopProvider: React.FC<{
  children: React.ReactNode;
  shopScopeKey?: string | null;
  shopNameHint?: string;
  ownerEmailHint?: string | null;
}> = ({ children, shopScopeKey, shopNameHint, ownerEmailHint }) => {
  const [state, dispatch] = useReducer(shopReducer, undefined, () =>
    loadShopState(shopScopeKey, {
      emptyWhenMissing: Boolean(shopScopeKey),
      shopName: shopNameHint,
      ownerName: ownerEmailHint ? ownerEmailHint.split('@')[0] : undefined,
    }),
  );
  const isOnline = useOnlineStatus();
  const [aiHealth, setAiHealth] = useState<AiHealthStatus | null>(null);
  const [aiChecking, setAiChecking] = useState<boolean>(isOnline);
  const [dbStatus, setDbStatus] = useState<DbStatus | null>(null);
  const [dbSyncing, setDbSyncing] = useState<boolean>(false);
  const [dbSyncError, setDbSyncError] = useState<string>('');
  const [dbNeedsMigration, setDbNeedsMigration] = useState<boolean>(false);
  const [dbLocalPendingCount, setDbLocalPendingCount] = useState<number>(0);
  const [dbPendingBreakdown, setDbPendingBreakdown] = useState<UnsyncedBreakdown | null>(null);
  const [dbLastSyncedAt, setDbLastSyncedAt] = useState<string | null>(null);
  // Captured before the first saveShopState() effect so we know whether this shop
  // already had real saved localStorage data vs. fresh empty/seed state.
  const hadSavedLocalRef = useRef<boolean>(hasSavedLocalState(shopScopeKey));
  const latestStateRef = useRef<ShopState>(state);
  const pendingDbWritesRef = useRef<PendingDbWrite[]>([]);
  const syncInFlightRef = useRef<boolean>(false);
  const lastDbSyncAtRef = useRef<number>(0);
  const flushingQueueRef = useRef<boolean>(false);
  // Prevents in-flight refreshes or queued writes from committing after sign-out / shop switch.
  const activeRef = useRef<boolean>(true);

  latestStateRef.current = state;

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      // Drop any pending writes owned by the outgoing shop session so they can NEVER
      // flush under a different shopkeeper's auth token.
      pendingDbWritesRef.current = [];
      syncInFlightRef.current = false;
      flushingQueueRef.current = false;
    };
  }, []);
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
    saveShopState(state, shopScopeKey);
  }, [shopScopeKey, state]);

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
      setDbStatus(null);
      setDbNeedsMigration(false);
      return;
    }
    void refreshAiHealth();
  }, [isOnline, refreshAiHealth]);

  const hydrateFromDbResponse = useCallback(
    (remote: Awaited<ReturnType<typeof fetchDbState>>) => {
      if (!activeRef.current) return;
      const currentLocal = latestStateRef.current;
      if (!remote.hasData) {
        setDbNeedsMigration(true);
        setDbPendingBreakdown(null);
        setDbLocalPendingCount(
          currentLocal.customers.length +
            currentLocal.products.length +
            currentLocal.bills.length +
            currentLocal.ledger.length +
            (currentLocal.offerSendLogs?.length ?? 0) +
            (currentLocal.savedOffers?.length ?? 0),
        );
        return;
      }

      if (hadSavedLocalRef.current) {
        // Non-destructive cloud-first merge:
        // - Loads ALL cloud records immediately (Chrome & Firefox stay in sync).
        // - Drops demo seed records missing from Supabase.
        // - Keeps genuine unsynced non-seed local records untouched alongside cloud data.
        const { state: mergedState, breakdown } = mergeRemoteWithUnsyncedLocal(
          currentLocal,
          remote,
        );
        if (breakdown.total > 0) {
          saveLocalBackupIfAbsent(currentLocal, shopScopeKey);
          setDbNeedsMigration(true);
          setDbLocalPendingCount(breakdown.total);
          setDbPendingBreakdown(breakdown);
        } else {
          setDbNeedsMigration(false);
          setDbLocalPendingCount(0);
          setDbPendingBreakdown(null);
        }
        setDbLastSyncedAt(new Date().toISOString());
        lastDbSyncAtRef.current = Date.now();
        dispatch({ type: 'IMPORT_STATE', payload: mergedState });
        return;
      }

      // Fresh browser (no prior localStorage): load exact Supabase state (no demo seed).
      setDbNeedsMigration(false);
      setDbLocalPendingCount(0);
      setDbPendingBreakdown(null);
      setDbLastSyncedAt(new Date().toISOString());
      lastDbSyncAtRef.current = Date.now();
      dispatch({
        type: 'IMPORT_STATE',
        payload: {
          settings: remote.settings ?? currentLocal.settings,
          products: remote.products,
          customers: remote.customers,
          bills: remote.bills,
          ledger: remote.ledger,
          nextBillNumber: remote.nextBillNumber,
          offerSendLogs: remote.offerSendLogs,
          savedOffers: remote.savedOffers,
        },
      });
    },
    [shopScopeKey],
  );

  const flushQueuedDbWrites = useCallback(async () => {
    if (!activeRef.current || flushingQueueRef.current || !isBrowserOnline()) return;
    if (pendingDbWritesRef.current.length === 0) return;

    flushingQueueRef.current = true;
    const toFlush = pendingDbWritesRef.current;
    pendingDbWritesRef.current = [];
    try {
      const result = await flushPendingWrites(toFlush);
      if (!activeRef.current) return;
      if (result.failed.length > 0) {
        pendingDbWritesRef.current = [...result.failed, ...pendingDbWritesRef.current];
        setDbSyncError(result.lastError || 'Some local changes could not sync yet.');
      } else {
        setDbSyncError('');
      }
      if (result.flushed > 0) {
        const remote = await fetchDbState();
        if (activeRef.current) {
          hydrateFromDbResponse(remote);
        }
      }
    } catch (err) {
      if (!activeRef.current) return;
      pendingDbWritesRef.current = [...toFlush, ...pendingDbWritesRef.current];
      setDbSyncError(err instanceof Error ? err.message : 'Could not flush queued database writes.');
    } finally {
      flushingQueueRef.current = false;
    }
  }, [hydrateFromDbResponse]);

  const refreshDbState = useCallback(async () => {
    if (!isBrowserOnline()) {
      setDbStatus(null);
      setDbNeedsMigration(false);
      setDbLocalPendingCount(0);
      setDbPendingBreakdown(null);
      return;
    }
    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    setDbSyncing(true);
    setDbSyncError('');
    try {
      const status = await checkDbStatus();
      setDbStatus(status);
      if (status.configured && status.connected) {
        if (pendingDbWritesRef.current.length > 0) {
          await flushQueuedDbWrites();
        }
        const remote = await fetchDbState();
        hydrateFromDbResponse(remote);
      }
    } catch (err) {
      setDbStatus({
        provider: 'supabase-postgres',
        configured: true,
        connected: false,
        message: err instanceof Error ? err.message : 'Database temporarily unreachable.',
      });
    } finally {
      syncInFlightRef.current = false;
      setDbSyncing(false);
    }
  }, [flushQueuedDbWrites, hydrateFromDbResponse]);

  useEffect(() => {
    if (isOnline) {
      void refreshDbState();
    }
    // Run on connectivity transitions only to avoid re-hydrating over every local edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  // Flush any writes queued during Render cold-start once DB connectivity is confirmed.
  useEffect(() => {
    if (isOnline && dbStatus?.connected && pendingDbWritesRef.current.length > 0) {
      void flushQueuedDbWrites();
    }
  }, [dbStatus?.connected, flushQueuedDbWrites, isOnline]);

  // Automatically refresh cloud data when switching back to this browser tab (throttled).
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (!isBrowserOnline() || syncInFlightRef.current) return;
      if (Date.now() - lastDbSyncAtRef.current < 5000) return;
      void refreshDbState();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refreshDbState]);

  const runDbSync = useCallback(
    (
      task: () => Promise<unknown>,
      fallbackMessage: string,
      options?: { queueId?: string; requiresRehydrate?: boolean },
    ) => {
      if (!isBrowserOnline()) return;
      if (!dbStatus?.connected) {
        // Queue writes performed before DB status is ready (e.g., during Render cold start).
        const queueId = options?.queueId ?? uid('sync');
        pendingDbWritesRef.current = enqueuePendingWrite(pendingDbWritesRef.current, {
          id: queueId,
          task,
          fallbackMessage,
          requiresRehydrate: options?.requiresRehydrate,
        });
        return;
      }
      void task()
        .then(async () => {
          setDbSyncError('');
          if (options?.requiresRehydrate) {
            const remote = await fetchDbState();
            hydrateFromDbResponse(remote);
          }
        })
        .catch((err) => {
          setDbSyncError(err instanceof Error ? err.message : fallbackMessage);
        });
    },
    [dbStatus?.connected, hydrateFromDbResponse],
  );

  const migrateLocalToDb = useCallback(async (): Promise<DbMigrateResult> => {
    setDbSyncing(true);
    setDbSyncError('');
    try {
      saveLocalBackupIfAbsent(latestStateRef.current, shopScopeKey);
      const result = await migrateLocalSnapshot(latestStateRef.current);
      const remote = await fetchDbState();
      hydrateFromDbResponse(remote);
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to migrate local data to database.';
      setDbSyncError(msg);
      throw err;
    } finally {
      setDbSyncing(false);
    }
  }, [hydrateFromDbResponse]);

  const saveGeneratedOffers = useCallback(
    async (offers: SmartOffer[], language: LangCode) => {
      dispatch({ type: 'SET_SAVED_OFFERS', payload: offers });
      if (!isBrowserOnline()) return;
      if (!dbStatus?.connected) {
        pendingDbWritesRef.current = enqueuePendingWrite(pendingDbWritesRef.current, {
          id: 'saved-offers',
          task: () => persistOffers(offers, language),
          fallbackMessage: 'Could not save offers to database.',
          requiresRehydrate: true,
        });
        return;
      }
      try {
        const res = await persistOffers(offers, language);
        dispatch({ type: 'SET_SAVED_OFFERS', payload: res.offers });
        setDbSyncError('');
      } catch (err) {
        setDbSyncError(err instanceof Error ? err.message : 'Could not save offers to database.');
      }
    },
    [dbStatus?.connected],
  );

  const setOfferReviewed = useCallback(
    (offerId: string, reviewed: boolean) => {
      dispatch({ type: 'SET_OFFER_REVIEWED', payload: { id: offerId, reviewed } });
      runDbSync(() => persistOfferReview(offerId, reviewed), 'Could not update offer review status.');
    },
    [runDbSync],
  );

  const setLang = (lang: LangCode) => {
    const voiceMap: Record<LangCode, ShopSettings['voiceLanguage']> = {
      en: 'en-IN',
      hi: 'hi-IN',
      te: 'te-IN',
    };
    const patch = { defaultLanguage: lang, voiceLanguage: voiceMap[lang] };
    dispatch({
      type: 'UPDATE_SETTINGS',
      payload: patch,
    });
    runDbSync(() => persistSettings(patch), 'Could not sync language setting to database.', {
      queueId: 'settings-lang',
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
    dbStatus,
    dbSyncing,
    dbSyncError,
    dbNeedsMigration,
    dbLocalPendingCount,
    dbPendingBreakdown,
    dbLastSyncedAt,
    refreshDbState,
    migrateLocalToDb,
    saveGeneratedOffers,
    setOfferReviewed,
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
    updateSettings: (patch) => {
      dispatch({ type: 'UPDATE_SETTINGS', payload: patch });
      runDbSync(() => persistSettings(patch), 'Could not save settings to database.', {
        queueId: 'settings-patch',
      });
    },
    addProduct: (product) => {
      const created: Product = { ...product, id: uid('prod') };
      dispatch({ type: 'ADD_PRODUCT', payload: created });
      runDbSync(() => persistProduct(created), 'Could not save product to database.', {
        queueId: `product-${created.id}`,
      });
    },
    updateProduct: (product) => {
      dispatch({ type: 'UPDATE_PRODUCT', payload: product });
      runDbSync(() => persistProduct(product), 'Could not update product in database.', {
        queueId: `product-${product.id}`,
      });
    },
    deleteProduct: (id) => {
      dispatch({ type: 'DELETE_PRODUCT', payload: id });
      runDbSync(() => removeProductDb(id), 'Could not delete product from database.', {
        queueId: `product-del-${id}`,
      });
    },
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
      runDbSync(() => persistCustomerCreate(created), 'Could not save customer to database.', {
        queueId: `customer-${created.id}`,
      });
      return created;
    },
    updateCustomer: (customer) => {
      dispatch({ type: 'UPDATE_CUSTOMER', payload: customer });
      runDbSync(() => persistCustomerUpdate(customer), 'Could not update customer in database.', {
        queueId: `customer-${customer.id}`,
      });
    },
    deleteCustomer: (id) => {
      dispatch({ type: 'DELETE_CUSTOMER', payload: id });
      runDbSync(() => removeCustomerDb(id), 'Could not delete customer from database.', {
        queueId: `customer-del-${id}`,
      });
    },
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

      const billId = payload.id || uid('bill');
      dispatch({ type: 'CREATE_BILL', payload: { ...payload, id: billId } });
      runDbSync(
        () =>
          persistBillAtomic({
            id: billId,
            customerId: payload.customerId,
            customerName: payload.customerName,
            customerPhone: normalizedPhone,
            items: payload.items,
            discount: payload.discount,
            amountPaid: payload.amountPaid,
            paymentMode: payload.paymentMode,
            source: payload.source,
            rawCommand: payload.rawCommand,
            language: payload.language,
          }),
        'Could not save bill to database.',
        {
          queueId: `bill-${billId}`,
          // Re-hydrate from DB so newly auto-registered customer IDs & bill numbers match exactly.
          requiresRehydrate: true,
        },
      );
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
      runDbSync(
        () =>
          persistLedgerEntry({
            id: entryId,
            customerId: customer.id,
            entryType: payload.entryType,
            amount: safeAmount,
            paymentMode: payload.paymentMode,
            note: payload.note,
          }),
        'Could not save ledger entry to database.',
        { queueId: `ledger-${entryId}` },
      );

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
      runDbSync(() => persistOfferSendLog(log), 'Could not save offer tracking log.', {
        queueId: `offerlog-${log.id}`,
      });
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
      runDbSync(() => persistOfferSendLog(updated), 'Could not update offer tracking log.', {
        queueId: `offerlog-${updated.id}`,
      });
      return updated;
    },
    importState: (newState) => {
      hadSavedLocalRef.current = true;
      dispatch({ type: 'IMPORT_STATE', payload: newState });
      if (dbStatus?.connected) {
        setDbNeedsMigration(true);
      }
    },
    resetDemo: () => {
      clearShopState(shopScopeKey);
      dispatch({ type: 'RESET_DEMO' });
    },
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
