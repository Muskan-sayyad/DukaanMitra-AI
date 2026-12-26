import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { AiStatusBadge } from '../components/StatusBadge';
import { LANG_META } from '../data/translations';
import { exportShopStateJson, parseImportedState } from '../store/persistence';
import { useShop } from '../store/ShopContext';
import type { LangCode } from '../types/domain';

export const SettingsPage: React.FC = () => {
  const {
    state,
    lang,
    setLang,
    isOnline,
    aiHealth,
    aiChecking,
    refreshAiHealth,
    updateSettings,
    importState,
    resetDemo,
  } = useShop();

  const [shopName, setShopName] = useState(state.settings.shopName);
  const [ownerName, setOwnerName] = useState(state.settings.ownerName);
  const [phone, setPhone] = useState(state.settings.phone);
  const [address, setAddress] = useState(state.settings.address);
  const [upiId, setUpiId] = useState(state.settings.upiId);
  const [saved, setSaved] = useState(false);
  const [backupMsg, setBackupMsg] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({ shopName, ownerName, phone, address, upiId });
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2500);
  };

  const handleExport = () => {
    const json = exportShopStateJson(state);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dukaanmitra-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupMsg('Backup JSON downloaded.');
  };

  const handleImport = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedState(text);
      importState(parsed);
      setBackupMsg('Backup restored successfully!');
    } catch (err) {
      setBackupMsg(err instanceof Error ? err.message : 'Could not import backup.');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-[#18221e]">
          Settings &amp; AI Backend
        </h1>
        <p className="text-sm text-[#5a6761]">
          Manage your shop profile, language defaults, backups, and FastAPI Gemini AI connection.
        </p>
      </div>

      {/* Secure Backend Proxy Status Card */}
      <div className="rounded-3xl border border-[#e4e1d8] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#e6f2ef] text-[#0f5f51]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-[#18221e]">
                Secure Gemini AI Proxy (Python FastAPI)
              </h2>
              <p className="text-xs text-[#5a6761]">
                Your API key stays strictly inside <code>server/.env</code> — never in browser code.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <AiStatusBadge isOnline={isOnline} health={aiHealth} checking={aiChecking} lang={lang} />
            <button
              type="button"
              onClick={() => void refreshAiHealth()}
              disabled={!isOnline}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[#e4e1d8] px-3 py-1.5 text-xs font-bold text-[#18221e] hover:bg-[#f6f5f0] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${aiChecking ? 'animate-spin' : ''}`} />
              Check
            </button>
          </div>
        </div>

        <div className="mt-4 rounded-2xl bg-[#faf9f5] p-4 text-xs leading-relaxed text-[#394540]">
          <div className="mb-1.5 font-extrabold text-[#18221e]">
            Beginner Setup (2 quick steps):
          </div>
          <ol className="list-inside list-decimal space-y-1.5">
            <li>
              Copy <code>server/.env.example</code> to <code>server/.env</code> and paste your{' '}
              <code>GEMINI_API_KEY</code> (free from Google AI Studio).
            </li>
            <li>
              Start the proxy server in a terminal:
              <pre className="mt-1 overflow-x-auto rounded-lg bg-[#18221e] px-3 py-2 text-[11px] text-emerald-200">
                cd server && .venv/bin/uvicorn main:app --reload --port 8000
              </pre>
            </li>
          </ol>
          {aiHealth && (
            <p className="mt-2 font-semibold text-[#0b4a3f]">
              Proxy reachable • Active model: <code>{aiHealth.model}</code> • AI key configured:{' '}
              <strong>{aiHealth.aiConfigured ? 'Yes' : 'Not yet'}</strong> • Gemini reachable:{' '}
              <strong>{aiHealth.geminiReachable ? 'Yes' : 'No'}</strong>
            </p>
          )}
          {!isOnline && (
            <p className="mt-2 font-semibold text-amber-800">
              OFFLINE — Local shop features remain available. Reconnect to check Gemini API status.
            </p>
          )}
        </div>
      </div>

      {/* Shop Profile Form */}
      <form
        onSubmit={handleSaveProfile}
        className="space-y-4 rounded-3xl border border-[#e4e1d8] bg-white p-5"
      >
        <h2 className="text-base font-extrabold text-[#18221e]">Shop Profile</h2>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-bold text-[#394540]">Shop Name</label>
            <input
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-[#394540]">Owner Name</label>
            <input
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-[#394540]">Shop Phone</label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-[#394540]">
              UPI ID (used in reminders)
            </label>
            <input
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              placeholder="yourshop@upi"
              className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-bold text-[#394540]">Address</label>
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-bold text-[#394540]">
            Default App &amp; Voice Language
          </label>
          <div className="flex flex-wrap gap-2">
            {(['en', 'hi', 'te'] as LangCode[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                className={`cursor-pointer rounded-xl px-4 py-2 text-xs font-bold ${
                  lang === code
                    ? 'bg-[#0f5f51] text-white'
                    : 'bg-[#f1efe8] text-[#5a6761]'
                }`}
              >
                {LANG_META[code].nativeLabel} ({LANG_META[code].label})
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 pt-1">
          <button
            type="submit"
            className="cursor-pointer rounded-xl bg-[#0f5f51] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#0b4a3f]"
          >
            Save Shop Profile
          </button>
          {saved && (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-[#0f5f51]">
              <CheckCircle2 className="h-4 w-4" />
              Saved!
            </span>
          )}
        </div>
      </form>

      {/* Data Backup & Reset */}
      <div className="rounded-3xl border border-[#e4e1d8] bg-white p-5">
        <h2 className="text-base font-extrabold text-[#18221e]">Data Backup &amp; Demo Reset</h2>
        <p className="mt-0.5 text-xs text-[#5a6761]">
          All shop records persist automatically in your browser. Export a JSON backup anytime.
        </p>

        <div className="mt-4 flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#e4e1d8] bg-[#faf9f5] px-4 py-2.5 text-sm font-bold text-[#18221e] hover:bg-[#f1efe8]"
          >
            <Download className="h-4 w-4" />
            Export JSON Backup
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#e4e1d8] bg-[#faf9f5] px-4 py-2.5 text-sm font-bold text-[#18221e] hover:bg-[#f1efe8]"
          >
            <Upload className="h-4 w-4" />
            Import Backup
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => void handleImport(e.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            onClick={() => {
              if (confirm('Reset all shop data back to the sample kirana demo dataset?')) {
                resetDemo();
                setBackupMsg('Demo data reset.');
              }
            }}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-bold text-rose-700 hover:bg-rose-100"
          >
            <RotateCcw className="h-4 w-4" />
            Reset Demo Data
          </button>
        </div>

        {backupMsg && <p className="mt-3 text-xs font-bold text-[#0f5f51]">{backupMsg}</p>}
      </div>
    </div>
  );
};
