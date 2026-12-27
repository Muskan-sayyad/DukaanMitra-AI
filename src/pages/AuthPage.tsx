import React, { useState } from 'react';
import { CheckCircle2, Loader2, Lock, Mail, ShieldCheck, Store } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export const AuthPage: React.FC = () => {
  const { configured, signIn, signUp, authError } = useAuth();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [shopName, setShopName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    if (!email.trim() || !password) {
      setError('Please enter both email and password.');
      return;
    }
    if (mode === 'signup' && password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (mode === 'signup' && !shopName.trim()) {
      setError('Please enter your shop name.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        const res = await signIn(email, password);
        if (res.error) setError(res.error);
      } else {
        const res = await signUp({ email, password, shopName });
        if (res.error) {
          setError(res.error);
        } else if (res.needsEmailConfirmation) {
          setNotice(
            'Account created! Please check your email to confirm your account, then sign in.',
          );
          setMode('login');
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!configured) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#faf9f5] px-4 py-10">
        <div className="w-full max-w-md rounded-3xl border border-[#e4e1d8] bg-white p-7 shadow-sm">
          <div className="flex items-center gap-3">
            <img
              src="/logo.png"
              alt="DukaanMitra AI logo"
              className="h-11 w-11 shrink-0 rounded-2xl object-cover ring-1 ring-[#0f5f51]/20 shadow-sm"
            />
            <div>
              <h1 className="text-lg font-extrabold text-[#18221e]">DukaanMitra AI</h1>
              <p className="text-xs text-[#5a6761]">Authentication setup required</p>
            </div>
          </div>
          <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900">
            Configure the public Supabase Auth environment variables in <code>.env.local</code> /
            Vercel to enable secure shopkeeper login:
            <ul className="mt-2 list-inside list-disc space-y-1 font-mono text-[11px]">
              <li>VITE_SUPABASE_URL</li>
              <li>VITE_SUPABASE_ANON_KEY</li>
            </ul>
            <p className="mt-2 font-sans text-[11px]">
              Never place a Supabase service-role key, database password, or AI API key in frontend
              environment variables.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#faf9f5] px-4 py-10">
      <div className="w-full max-w-md rounded-3xl border border-[#e4e1d8] bg-white p-7 shadow-sm">
        <div className="flex items-center gap-3">
          <img
            src="/logo.png"
            alt="DukaanMitra AI logo"
            className="h-12 w-12 shrink-0 rounded-2xl object-cover ring-1 ring-[#0f5f51]/25 shadow-sm"
          />
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-[#0b4a3f]">
              DukaanMitra AI
            </h1>
            <p className="text-xs text-[#5a6761]">
              Secure multi-shop assistant for kirana owners
            </p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-1 rounded-2xl bg-[#f1efe8] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
              setNotice('');
            }}
            className={`cursor-pointer rounded-xl py-2 text-xs font-bold transition ${
              mode === 'login' ? 'bg-white text-[#0b4a3f] shadow-sm' : 'text-[#5a6761]'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError('');
              setNotice('');
            }}
            className={`cursor-pointer rounded-xl py-2 text-xs font-bold transition ${
              mode === 'signup' ? 'bg-white text-[#0b4a3f] shadow-sm' : 'text-[#5a6761]'
            }`}
          >
            Register Shop
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          {mode === 'signup' && (
            <div>
              <label
                htmlFor="auth-shop-name"
                className="mb-1 block text-xs font-bold text-[#394540]"
              >
                Shop Name
              </label>
              <div className="relative">
                <Store className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#8c9691]" />
                <input
                  id="auth-shop-name"
                  type="text"
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="e.g. Sri Lakshmi Kirana Store"
                  className="w-full rounded-xl border border-[#e4e1d8] bg-[#faf9f5] py-2 pl-9 pr-3 text-sm outline-none focus:border-[#0f5f51] focus:bg-white"
                  required
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="mb-1 block text-xs font-bold text-[#394540]">
              Email Address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#8c9691]" />
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="shopkeeper@example.com"
                className="w-full rounded-xl border border-[#e4e1d8] bg-[#faf9f5] py-2 pl-9 pr-3 text-sm outline-none focus:border-[#0f5f51] focus:bg-white"
                required
              />
            </div>
          </div>

          <div>
            <label htmlFor="auth-password" className="mb-1 block text-xs font-bold text-[#394540]">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#8c9691]" />
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'At least 6 characters' : 'Enter your password'}
                className="w-full rounded-xl border border-[#e4e1d8] bg-[#faf9f5] py-2 pl-9 pr-3 text-sm outline-none focus:border-[#0f5f51] focus:bg-white"
                required
              />
            </div>
          </div>

          {(error || authError) && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error || authError}
            </div>
          )}

          {notice && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>{notice}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#0f5f51] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#0b4a3f] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === 'login' ? 'Sign In to My Shop' : 'Create My Shop Account'}
          </button>
        </form>

        <div className="mt-5 flex items-center justify-center gap-1.5 text-[11px] font-medium text-[#5a6761]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#0f5f51]" />
          Each shop&apos;s records are strictly isolated with Supabase Auth &amp; RLS.
        </div>
      </div>
    </div>
  );
};
