import React, { createContext, useCallback, useContext, useEffect, useReducer, useState } from 'react';
import { createSeedState } from '../data/seedData';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { checkAiHealth } from '../services/api';
import { isBrowserOnline } from '../utils/connectivity';
import { roundMoney } from './calculations';
import { clearShopState, loadShopState, saveShopState } from './persistence';
import type {
  AiHealthStatus,
  Bill,
  BillItem,
  Customer,
  LangCode,
  LedgerEntry,
  PaymentMode,
  Product,
  ShopSettings,
  ShopState,
} from '../types/domain';

type Action =
  | { type: 'UPDATE_SETTINGS'; payload: Partial<ShopSettings> }
  | { type: 'ADD_PRODUCT'; payload: Product }
  | { type: 'UPDATE_PRODUCT'; payload: Product }
  | { type: 'DELETE_PRODUCT'; payload: string }
  | { type: 'ADD_CUSTOMER'; payload: Customer }
  | { type: 'UPDATE_CUSTOMER'; payload: Customer }
  | { type: 'DELETE_CUSTOMER'; payload: string }
  | {
      type: 'CREATE_BILL';
      payload: {
        customerId: string | null;
        customerName: string;
        items: BillItem[];
        discount: number;
        amountPaid: number;
        paymentMode: PaymentMode;
        source: Bill['source'];
        rawCommand?: string;
        language: LangCode;
      };
    }
  | {
      type: 'RECORD_LEDGER_ENTRY';
      payload: {
        customerId: string;
        entryType: LedgerEntry['type'];
        amount: number;
        paymentMode?: 'cash' | 'upi' | 'bank';
        note: string;
      };
    }
  | { type: 'IMPORT_STATE'; payload: ShopState }
  | { type: 'RESET_DEMO' };

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function shopReducer(state: ShopState, action: Action): ShopState {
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

    case 'ADD_CUSTOMER':
      return { ...state, customers: [action.payload, ...state.customers] };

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

      const newBill: Bill = {
        id: billId,
        billNumber,
        customerId,
        customerName: customerName.trim() || 'Walk-in Customer',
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

      // Deduct inventory stock & increment 30-day sales counter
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

      // Automatically record credit in customer ledger when balance remains unpaid
      const updatedLedger = [...state.ledger];
      if (customerId && creditAmount > 0) {
        updatedLedger.unshift({
          id: uid('led'),
          customerId,
          type: 'credit',
          amount: creditAmount,
          billId,
          note: `Credit from bill ${billNumber}`,
          createdAt: now,
        });
      }

      return {
        ...state,
        products: updatedProducts,
        bills: [newBill, ...state.bills],
        ledger: updatedLedger,
        nextBillNumber: state.nextBillNumber + 1,
      };
    }

    case 'RECORD_LEDGER_ENTRY': {
      const amount = roundMoney(Math.max(0, action.payload.amount));
      if (amount <= 0) return state;
      const entry: LedgerEntry = {
        id: uid('led'),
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
  updateSettings: (patch: Partial<ShopSettings>) => void;
  addProduct: (product: Omit<Product, 'id'>) => void;
  updateProduct: (product: Product) => void;
  deleteProduct: (id: string) => void;
  addCustomer: (customer: Omit<Customer, 'id' | 'createdAt'>) => Customer;
  updateCustomer: (customer: Customer) => void;
  deleteCustomer: (id: string) => void;
  createBill: (payload: {
    customerId: string | null;
    customerName: string;
    items: BillItem[];
    discount: number;
    amountPaid: number;
    paymentMode: PaymentMode;
    source: Bill['source'];
    rawCommand?: string;
    language: LangCode;
  }) => void;
  recordLedgerEntry: (payload: {
    customerId: string;
    entryType: LedgerEntry['type'];
    amount: number;
    paymentMode?: 'cash' | 'upi' | 'bank';
    note: string;
  }) => void;
  importState: (newState: ShopState) => void;
  resetDemo: () => void;
}

const ShopContext = createContext<ShopContextValue | null>(null);

export const ShopProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(shopReducer, undefined, loadShopState);
  const isOnline = useOnlineStatus();
  const [aiHealth, setAiHealth] = useState<AiHealthStatus | null>(null);
  const [aiChecking, setAiChecking] = useState<boolean>(isOnline);

  useEffect(() => {
    saveShopState(state);
  }, [state]);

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

  const value: ShopContextValue = {
    state,
    lang: state.settings.defaultLanguage,
    setLang,
    isOnline,
    aiHealth,
    aiChecking,
    refreshAiHealth,
    updateSettings: (patch) => dispatch({ type: 'UPDATE_SETTINGS', payload: patch }),
    addProduct: (product) =>
      dispatch({ type: 'ADD_PRODUCT', payload: { ...product, id: uid('prod') } }),
    updateProduct: (product) => dispatch({ type: 'UPDATE_PRODUCT', payload: product }),
    deleteProduct: (id) => dispatch({ type: 'DELETE_PRODUCT', payload: id }),
    addCustomer: (customer) => {
      const created: Customer = {
        ...customer,
        id: uid('cust'),
        createdAt: new Date().toISOString(),
      };
      dispatch({ type: 'ADD_CUSTOMER', payload: created });
      return created;
    },
    updateCustomer: (customer) => dispatch({ type: 'UPDATE_CUSTOMER', payload: customer }),
    deleteCustomer: (id) => dispatch({ type: 'DELETE_CUSTOMER', payload: id }),
    createBill: (payload) => dispatch({ type: 'CREATE_BILL', payload }),
    recordLedgerEntry: (payload) => dispatch({ type: 'RECORD_LEDGER_ENTRY', payload }),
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
