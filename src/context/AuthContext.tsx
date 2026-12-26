import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { buildApiUrl } from '../config/api';
import {
  buildAuthHeaders,
  getSupabaseClient,
  isSupabaseAuthConfigured,
  setAuthTokenProvider,
} from '../lib/supabase';
import { isBrowserOnline } from '../utils/connectivity';

export interface ShopProfile {
  userId: string;
  email: string;
  shopId: string;
  shopName: string;
}

const SHOP_META_PREFIX = 'dukaanmitra_ai_shop_meta_v1:';

function readCachedShopMeta(userId: string): ShopProfile | null {
  try {
    const raw = localStorage.getItem(`${SHOP_META_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ShopProfile>;
    if (!parsed.userId || !parsed.shopId) return null;
    return {
      userId: parsed.userId,
      email: parsed.email ?? '',
      shopId: parsed.shopId,
      shopName: parsed.shopName ?? 'My Kirana Shop',
    };
  } catch {
    return null;
  }
}

function writeCachedShopMeta(profile: ShopProfile): void {
  try {
    localStorage.setItem(`${SHOP_META_PREFIX}${profile.userId}`, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors gracefully.
  }
}

interface AuthContextValue {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  user: User | null;
  shopProfile: ShopProfile | null;
  shopLoading: boolean;
  authError: string;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signUp: (params: {
    email: string;
    password: string;
    shopName: string;
  }) => Promise<{ error?: string; needsEmailConfirmation?: boolean }>;
  signOut: () => Promise<void>;
  refreshShopProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const configured = isSupabaseAuthConfigured();
  const [loading, setLoading] = useState<boolean>(configured);
  const [session, setSession] = useState<Session | null>(null);
  const [shopProfile, setShopProfile] = useState<ShopProfile | null>(null);
  const [shopLoading, setShopLoading] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string>('');
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  useEffect(() => {
    setAuthTokenProvider(() => sessionRef.current?.access_token ?? null);
    return () => {
      setAuthTokenProvider(null);
    };
  }, []);

  const loadShopProfileForSession = useCallback(async (activeSession: Session | null) => {
    if (!activeSession?.user) {
      setShopProfile(null);
      setShopLoading(false);
      return;
    }
    const userId = activeSession.user.id;
    const cached = readCachedShopMeta(userId);
    if (cached) {
      setShopProfile(cached);
    }

    if (!isBrowserOnline()) {
      setShopLoading(false);
      return;
    }

    setShopLoading(true);
    try {
      const headers = await buildAuthHeaders({
        Authorization: `Bearer ${activeSession.access_token}`,
      });
      const res = await fetch(buildApiUrl('/api/auth/me'), { headers });
      if (!res.ok) {
        if (res.status === 401) {
          setAuthError('Your session expired. Please sign in again.');
        }
        return;
      }
      const profile = (await res.json()) as ShopProfile;
      // Only commit if the same user is still signed in.
      if (sessionRef.current?.user.id === userId) {
        setShopProfile(profile);
        writeCachedShopMeta(profile);
        setAuthError('');
      }
    } catch {
      // Offline / cold-start fallback keeps cached profile safely.
    } finally {
      setShopLoading(false);
    }
  }, []);

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) {
      setLoading(false);
      return;
    }

    let active = true;
    void client.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) {
        setAuthError(error.message);
      }
      const nextSession = data.session ?? null;
      sessionRef.current = nextSession;
      setSession(nextSession);
      setLoading(false);
      void loadShopProfileForSession(nextSession);
    });

    const { data: listener } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      const prevUserId = sessionRef.current?.user.id ?? null;
      const nextUserId = nextSession?.user.id ?? null;
      sessionRef.current = nextSession ?? null;
      setSession(nextSession ?? null);

      if (event === 'SIGNED_OUT' || !nextSession) {
        setShopProfile(null);
        setShopLoading(false);
        return;
      }
      if (prevUserId !== nextUserId || event === 'SIGNED_IN') {
        setShopProfile(readCachedShopMeta(nextSession.user.id));
        void loadShopProfileForSession(nextSession);
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [loadShopProfileForSession]);

  const signIn = useCallback(async (email: string, password: string) => {
    const client = getSupabaseClient();
    if (!client) return { error: 'Supabase Auth is not configured.' };
    setAuthError('');
    const { error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      setAuthError(error.message);
      return { error: error.message };
    }
    return {};
  }, []);

  const signUp = useCallback(
    async ({
      email,
      password,
      shopName,
    }: {
      email: string;
      password: string;
      shopName: string;
    }) => {
      const client = getSupabaseClient();
      if (!client) return { error: 'Supabase Auth is not configured.' };
      setAuthError('');
      const { data, error } = await client.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            shop_name: shopName.trim() || 'My Kirana Shop',
          },
        },
      });
      if (error) {
        setAuthError(error.message);
        return { error: error.message };
      }
      if (!data.session) {
        return { needsEmailConfirmation: true };
      }
      return {};
    },
    [],
  );

  const signOut = useCallback(async () => {
    const client = getSupabaseClient();
    setAuthError('');
    // Clear in-memory token reference immediately before calling signOut so no
    // trailing request can reuse the outgoing shop's token.
    sessionRef.current = null;
    setSession(null);
    setShopProfile(null);
    if (client) {
      await client.auth.signOut();
    }
  }, []);

  const refreshShopProfile = useCallback(async () => {
    await loadShopProfileForSession(sessionRef.current);
  }, [loadShopProfileForSession]);

  return (
    <AuthContext.Provider
      value={{
        configured,
        loading,
        session,
        user: session?.user ?? null,
        shopProfile,
        shopLoading,
        authError,
        signIn,
        signUp,
        signOut,
        refreshShopProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
