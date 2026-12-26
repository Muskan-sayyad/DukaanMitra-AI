import type { AiHealthStatus } from '../types/domain';

export type ConnectivityState = 'checking' | 'online' | 'offline' | 'unavailable';

export function isBrowserOnline(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean') {
    return true;
  }
  return navigator.onLine;
}

/**
 * Computes the true application connectivity state.
 * Only reports 'online' (Gemini AI available) when the browser is online,
 * the backend proxy responded, an API key is configured, AND Gemini API
 * itself was verified reachable.
 */
export function getConnectivityState(params: {
  isOnline: boolean;
  checking: boolean;
  aiHealth: AiHealthStatus | null;
}): ConnectivityState {
  const { isOnline, checking, aiHealth } = params;

  if (!isOnline) {
    return 'offline';
  }

  if (checking && !aiHealth) {
    return 'checking';
  }

  if (
    aiHealth &&
    aiHealth.aiConfigured === true &&
    aiHealth.geminiReachable === true &&
    aiHealth.aiAvailable === true
  ) {
    return 'online';
  }

  return 'unavailable';
}

export const OFFLINE_AI_MESSAGE =
  'OFFLINE — Local shop features (manual billing, customers, payments, inventory) are available. AI features are temporarily unavailable until you reconnect to the internet.';
