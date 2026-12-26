import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSeedState } from '../data/seedData';
import {
  ApiError,
  askShopAI,
  generateReminderWithAI,
  parseBillWithAI,
  suggestOffersWithAI,
} from '../services/api';
import { getConnectivityState, OFFLINE_AI_MESSAGE } from './connectivity';

describe('connectivity state', () => {
  it('returns offline whenever browser is offline, even with stale healthy aiHealth', () => {
    expect(
      getConnectivityState({
        isOnline: false,
        checking: false,
        aiHealth: {
          status: 'ok',
          provider: 'gemini',
          model: 'gemini-3.5-flash-lite',
          aiConfigured: true,
          geminiReachable: true,
          aiAvailable: true,
        },
      }),
    ).toBe('offline');
  });

  it('never reports online merely because an API key exists', () => {
    expect(
      getConnectivityState({
        isOnline: true,
        checking: false,
        aiHealth: {
          status: 'ok',
          provider: 'gemini',
          model: 'gemini-3.5-flash-lite',
          aiConfigured: true,
          geminiReachable: false,
          aiAvailable: false,
        },
      }),
    ).toBe('unavailable');

    expect(
      getConnectivityState({
        isOnline: true,
        checking: false,
        aiHealth: {
          status: 'ok',
          provider: 'gemini',
          model: 'gemini-3.5-flash-lite',
          aiConfigured: true,
        },
      }),
    ).toBe('unavailable');
  });

  it('reports unavailable when internet exists but backend is unreachable', () => {
    expect(
      getConnectivityState({
        isOnline: true,
        checking: false,
        aiHealth: null,
      }),
    ).toBe('unavailable');
  });

  it('reports online only when browser, backend, key, and Gemini reachability are all confirmed', () => {
    expect(
      getConnectivityState({
        isOnline: true,
        checking: false,
        aiHealth: {
          status: 'ok',
          provider: 'gemini',
          model: 'gemini-3.5-flash-lite',
          aiConfigured: true,
          geminiReachable: true,
          aiAvailable: true,
        },
      }),
    ).toBe('online');
  });
});

describe('offline API short-circuit', () => {
  const originalNavigator = globalThis.navigator;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      configurable: true,
    });
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('prevents Gemini backend calls immediately when navigator.onLine is false', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
    });
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const state = createSeedState();

    await expect(
      askShopAI({ question: 'total profit?', language: 'en', state, history: [] }),
    ).rejects.toMatchObject({
      name: ApiError.name,
      code: 'DEVICE_OFFLINE',
      message: OFFLINE_AI_MESSAGE,
    });

    await expect(
      parseBillWithAI({
        transcript: '2 kg rice',
        language: 'en',
        products: state.products,
        customers: state.customers,
        ledger: state.ledger,
      }),
    ).rejects.toMatchObject({ code: 'DEVICE_OFFLINE' });

    await expect(
      suggestOffersWithAI({ state, language: 'en' }),
    ).rejects.toMatchObject({ code: 'DEVICE_OFFLINE' });

    await expect(
      generateReminderWithAI({
        shopName: state.settings.shopName,
        upiId: state.settings.upiId,
        customerName: 'Raju',
        balance: 500,
        overdueDays: 4,
        recentItems: ['Rice'],
        language: 'en',
        tone: 'polite',
      }),
    ).rejects.toMatchObject({ code: 'DEVICE_OFFLINE' });

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
