import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;
let tokenProvider: (() => Promise<string | null> | string | null) | null = null;

export function getSupabaseUrl(): string {
  const raw =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.VITE_SUPABASE_URL ?? '')
      : '';
  const cleaned = raw.trim().replace(/\/+$/, '');
  if (!cleaned || cleaned.includes('your_project')) return '';
  return cleaned;
}

export function getSupabaseAnonKey(): string {
  const raw =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? '')
      : '';
  const cleaned = raw.trim();
  if (!cleaned || cleaned.includes('your_supabase_anon')) return '';
  return cleaned;
}

export function isSupabaseAuthConfigured(): boolean {
  return Boolean(getSupabaseUrl() && getSupabaseAnonKey());
}

/**
 * Returns the singleton Supabase browser client configured ONLY with public
 * VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY. Never uses a service-role key.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseAuthConfigured()) return null;
  if (!cachedClient) {
    cachedClient = createClient(getSupabaseUrl(), getSupabaseAnonKey(), {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return cachedClient;
}

/** Registers a provider returning the current Supabase access token (used by API clients). */
export function setAuthTokenProvider(
  provider: (() => Promise<string | null> | string | null) | null,
): void {
  tokenProvider = provider;
}

export async function getAuthAccessToken(): Promise<string | null> {
  if (tokenProvider) {
    return await tokenProvider();
  }
  const client = getSupabaseClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Builds JSON request headers including Authorization Bearer token when signed in. */
export async function buildAuthHeaders(extra?: HeadersInit): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (extra) {
    if (extra instanceof Headers) {
      extra.forEach((value, key) => {
        headers[key] = value;
      });
    } else if (Array.isArray(extra)) {
      extra.forEach(([key, value]) => {
        headers[key] = value;
      });
    } else {
      Object.assign(headers, extra);
    }
  }
  const token = await getAuthAccessToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}
