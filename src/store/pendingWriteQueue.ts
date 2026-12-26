export interface PendingDbWrite {
  id: string;
  task: () => Promise<unknown>;
  fallbackMessage: string;
  requiresRehydrate?: boolean;
}

export interface FlushQueueResult {
  flushed: number;
  failed: PendingDbWrite[];
  requiresRehydrate: boolean;
  lastError: string;
}

/**
 * Enqueues a database write created before DB connectivity was ready.
 * Deduplicates by `id` when an entry with the same ID is already waiting.
 */
export function enqueuePendingWrite(
  queue: PendingDbWrite[],
  entry: PendingDbWrite,
): PendingDbWrite[] {
  const existingIdx = queue.findIndex((item) => item.id === entry.id);
  if (existingIdx >= 0) {
    const next = [...queue];
    next[existingIdx] = entry;
    return next;
  }
  return [...queue, entry];
}

/**
 * Executes queued writes sequentially in FIFO order so dependent records
 * (e.g., customer -> bill -> payment) reach Supabase in creation order.
 */
export async function flushPendingWrites(
  queue: PendingDbWrite[],
): Promise<FlushQueueResult> {
  let flushed = 0;
  let requiresRehydrate = false;
  let lastError = '';
  const failed: PendingDbWrite[] = [];

  for (const item of queue) {
    try {
      await item.task();
      flushed += 1;
      if (item.requiresRehydrate) {
        requiresRehydrate = true;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : item.fallbackMessage;
      failed.push(item);
    }
  }

  return { flushed, failed, requiresRehydrate, lastError };
}
