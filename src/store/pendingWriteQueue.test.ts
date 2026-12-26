import { describe, expect, it, vi } from 'vitest';
import { enqueuePendingWrite, flushPendingWrites } from './pendingWriteQueue';

describe('pendingWriteQueue (writes before DB is ready / offline safety)', () => {
  it('deduplicates repeated writes with the same id keeping the latest task', async () => {
    const first = vi.fn(async () => undefined);
    const second = vi.fn(async () => undefined);

    let queue = enqueuePendingWrite([], {
      id: 'product-p1',
      task: first,
      fallbackMessage: 'Failed',
    });
    queue = enqueuePendingWrite(queue, {
      id: 'product-p1',
      task: second,
      fallbackMessage: 'Failed',
    });

    expect(queue).toHaveLength(1);
    const result = await flushPendingWrites(queue);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(result.flushed).toBe(1);
    expect(result.failed).toHaveLength(0);
  });

  it('flushes writes sequentially in FIFO order and preserves requiresRehydrate flag', async () => {
    const order: string[] = [];
    const queue = [
      {
        id: 'customer-c1',
        task: async () => {
          order.push('customer');
        },
        fallbackMessage: 'cust fail',
      },
      {
        id: 'bill-b1',
        task: async () => {
          order.push('bill');
        },
        fallbackMessage: 'bill fail',
        requiresRehydrate: true,
      },
      {
        id: 'ledger-l1',
        task: async () => {
          order.push('ledger');
        },
        fallbackMessage: 'ledger fail',
      },
    ];

    const result = await flushPendingWrites(queue);
    expect(order).toEqual(['customer', 'bill', 'ledger']);
    expect(result.flushed).toBe(3);
    expect(result.requiresRehydrate).toBe(true);
    expect(result.failed).toHaveLength(0);
  });

  it('keeps failed writes for retry without dropping subsequent offline-safe writes', async () => {
    const queue = [
      {
        id: 'fail-1',
        task: async () => {
          throw new Error('Render still waking up');
        },
        fallbackMessage: 'fallback',
      },
      {
        id: 'ok-2',
        task: async () => undefined,
        fallbackMessage: 'fallback',
      },
    ];

    const result = await flushPendingWrites(queue);
    expect(result.flushed).toBe(1);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].id).toBe('fail-1');
    expect(result.lastError).toBe('Render still waking up');
  });
});
