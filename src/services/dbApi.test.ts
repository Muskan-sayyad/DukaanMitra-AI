import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSeedState } from '../data/seedData';
import { checkDbStatus, fetchDbState, migrateLocalSnapshot } from './dbApi';

describe('dbApi', () => {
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

  it('short-circuits immediately when device is offline without calling fetch', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
    });
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    await expect(checkDbStatus()).rejects.toMatchObject({ code: 'DEVICE_OFFLINE' });
    await expect(fetchDbState()).rejects.toMatchObject({ code: 'DEVICE_OFFLINE' });
    await expect(migrateLocalSnapshot(createSeedState())).rejects.toMatchObject({
      code: 'DEVICE_OFFLINE',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('surfaces backend 503 DB_NOT_CONFIGURED errors cleanly', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      configurable: true,
    });
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => ({
        detail: {
          code: 'DB_NOT_CONFIGURED',
          message: 'DATABASE_URL is not configured on the backend server.',
        },
      }),
    })) as unknown as typeof fetch;

    await expect(fetchDbState()).rejects.toMatchObject({
      status: 503,
      code: 'DB_NOT_CONFIGURED',
    });
  });

  it('posts full ShopState snapshot to /api/db/migrate', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      configurable: true,
    });
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => ({
        inserted: { customers: 5 },
        skipped: { customers: 0 },
        counts: { customers: 5 },
      }),
    }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const state = createSeedState();
    const res = await migrateLocalSnapshot(state);
    expect(res.inserted.customers).toBe(5);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe('/api/db/migrate');
    expect(fetchSpy.mock.calls[0][1]?.method).toBe('POST');
  });
});
