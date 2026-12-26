import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AiStatusBadge } from '../components/StatusBadge';
import { getApiBaseUrl } from '../config/api';
import { LANG_META } from '../data/translations';
import {
  checkTeluguTtsStatus,
  getVoiceAvailability,
  SETTINGS_SAVED_ANNOUNCEMENTS,
  TTS_SAMPLE_MESSAGES,
  type TeluguTtsBackendStatus,
} from '../services/ttsService';
import {
  exportShopStateJson,
  formatUnsyncedBreakdown,
  parseImportedState,
} from '../store/persistence';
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
    dbStatus,
    dbSyncing,
    dbSyncError,
    dbNeedsMigration,
    dbLocalPendingCount,
    dbPendingBreakdown,
    dbLastSyncedAt,
    refreshDbState,
    migrateLocalToDb,
    voiceFeedbackEnabled,
    lastAnnouncement,
    announceSuccess,
    announceSuccessAsync,
    replayLastAnnouncement,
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
  const [dbMsg, setDbMsg] = useState('');
  const [ttsNotice, setTtsNotice] = useState('');

  const handleMigrateToDb = async () => {
    setDbMsg('Migrating local records safely (insert-only)...');
    try {
      const res = await migrateLocalToDb();
      const totalInserted =
        (res.inserted.customers ?? 0) +
        (res.inserted.products ?? 0) +
        (res.inserted.bills ?? 0) +
        (res.inserted.ledger ?? 0) +
        (res.inserted.offerSendLogs ?? 0) +
        (res.inserted.offers ?? 0);
      setDbMsg(
        `Migration complete! Inserted ${totalInserted} new record(s) (customers: ${res.inserted.customers ?? 0}, products: ${res.inserted.products ?? 0}, bills: ${res.inserted.bills ?? 0}, ledger: ${res.inserted.ledger ?? 0}). Existing database rows were preserved.`,
      );
    } catch (err) {
      setDbMsg(err instanceof Error ? err.message : 'Migration failed. Local data is safe.');
    }
  };
  const [teluguTtsStatus, setTeluguTtsStatus] = useState<TeluguTtsBackendStatus | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    if (!isOnline) {
      setTeluguTtsStatus(null);
      return;
    }
    void checkTeluguTtsStatus().then((status) => {
      if (active) setTeluguTtsStatus(status);
    });
    return () => {
      active = false;
    };
  }, [isOnline]);

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({ shopName, ownerName, phone, address, upiId });
    announceSuccess(SETTINGS_SAVED_ANNOUNCEMENTS[lang], lang);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2500);
  };

  const handleToggleVoiceFeedback = () => {
    const next = !voiceFeedbackEnabled;
    updateSettings({ voiceFeedbackEnabled: next });
    setTtsNotice(next ? 'Voice feedback turned ON.' : 'Voice feedback muted.');
    window.setTimeout(() => setTtsNotice(''), 2500);
  };

  const handleTestVoice = async () => {
    setTtsNotice('Checking voice…');
    const result = await announceSuccessAsync(TTS_SAMPLE_MESSAGES[lang], lang);
    if (!result.spoken) {
      setTtsNotice(
        result.message ||
          (result.reason === 'muted'
            ? 'Turn Voice Feedback ON to hear announcements.'
            : result.reason === 'unsupported'
              ? 'Text-to-speech is not supported in this browser.'
              : 'Could not play voice sample right now.'),
      );
    } else if (result.source === 'sarvam') {
      setTtsNotice(`Playing sample via Sarvam AI Bulbul (${result.locale} fallback).`);
    } else if (result.voiceName) {
      setTtsNotice(`Playing sample using "${result.voiceName}" (${result.locale}).`);
    } else {
      setTtsNotice(`Playing sample (${result.locale}).`);
    }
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
      setBackupMsg(
        dbStatus?.connected
          ? 'Backup restored locally! Click "Migrate Local Data (Safe)" above to insert any new records into Supabase without overwriting existing rows.'
          : 'Backup restored successfully!',
      );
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

      {/* Voice Feedback (Text-to-Speech) */}
      <div className="rounded-3xl border border-[#e4e1d8] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                voiceFeedbackEnabled
                  ? 'bg-[#e6f2ef] text-[#0f5f51]'
                  : 'bg-[#f1efe8] text-[#5a6761]'
              }`}
            >
              {voiceFeedbackEnabled ? (
                <Volume2 className="h-5 w-5" />
              ) : (
                <VolumeX className="h-5 w-5" />
              )}
            </div>
            <div>
              <h2 className="text-base font-extrabold text-[#18221e]">
                Voice Feedback (Text-to-Speech)
              </h2>
              <p className="text-xs text-[#5a6761]">
                Spoken confirmation for important successful actions in Telugu, Hindi, and English.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={voiceFeedbackEnabled}
            aria-label="Toggle voice feedback"
            onClick={handleToggleVoiceFeedback}
            className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full transition ${
              voiceFeedbackEnabled ? 'bg-[#0f5f51]' : 'bg-[#cbd2ce]'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 transform rounded-full bg-white shadow transition ${
                voiceFeedbackEnabled ? 'translate-x-7' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(['te', 'hi', 'en'] as LangCode[]).map((code) => {
            const avail = getVoiceAvailability(code);
            return (
              <div
                key={code}
                className="rounded-xl border border-[#efede6] bg-[#faf9f5] px-3 py-2 text-xs"
              >
                <div className="font-bold text-[#18221e]">
                  {LANG_META[code].nativeLabel} ({avail.locale})
                </div>
                <div className="mt-0.5 text-[11px] text-[#5a6761]">
                  {!avail.supported
                    ? code === 'te' && teluguTtsStatus?.configured
                      ? `Sarvam AI fallback ready (${teluguTtsStatus.model})`
                      : 'TTS unavailable in browser'
                    : avail.hasLanguageMatch && avail.voice
                      ? `Browser voice: ${avail.voice.name}`
                      : code === 'te'
                        ? !isOnline
                          ? 'No local voice • Offline (Sarvam needs internet)'
                          : teluguTtsStatus?.configured
                            ? `No local voice • Sarvam AI ready (${teluguTtsStatus.model})`
                            : teluguTtsStatus
                              ? 'No local voice • Add SARVAM_API_KEY in server/.env'
                              : 'No local voice • Backend TTS proxy offline'
                        : 'No local voice (uses browser fallback)'}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleTestVoice()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#0f5f51] px-4 py-2 text-xs font-bold text-white hover:bg-[#0b4a3f]"
          >
            <Volume2 className="h-3.5 w-3.5" />
            Test Voice ({LANG_META[lang].nativeLabel})
          </button>
          {lastAnnouncement && (
            <button
              type="button"
              onClick={() => void replayLastAnnouncement()}
              disabled={!voiceFeedbackEnabled}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#e4e1d8] bg-[#faf9f5] px-4 py-2 text-xs font-bold text-[#18221e] hover:bg-[#f1efe8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Replay Latest
            </button>
          )}
          {ttsNotice && <span className="text-xs font-semibold text-[#0b4a3f]">{ttsNotice}</span>}
        </div>
      </div>

      {/* Cloud Database (Supabase PostgreSQL) */}
      <div className="rounded-3xl border border-[#e4e1d8] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                dbStatus?.connected
                  ? 'bg-[#e6f2ef] text-[#0f5f51]'
                  : 'bg-[#f1efe8] text-[#5a6761]'
              }`}
            >
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-[#18221e]">
                Cloud Database (Supabase PostgreSQL)
              </h2>
              <p className="text-xs text-[#5a6761]">
                Backend target: <code>{getApiBaseUrl() || 'Local proxy (/api)'}</code> • Credentials stay strictly on the server.
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold ${
              !isOnline
                ? 'bg-amber-50 text-amber-800'
                : dbStatus?.connected
                  ? 'bg-[#e6f2ef] text-[#0b4a3f]'
                  : dbStatus && !dbStatus.configured
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-rose-50 text-rose-700'
            }`}
          >
            {!isOnline
              ? 'Offline (Local Cache)'
              : dbSyncing
                ? 'Syncing…'
                : dbStatus?.connected
                  ? 'Connected'
                  : dbStatus && !dbStatus.configured
                    ? 'Not Configured'
                    : 'Unavailable'}
          </span>
        </div>

        <p className="mt-3 text-xs text-[#394540]">
          {dbNeedsMigration && dbLocalPendingCount > 0 && dbStatus?.connected
            ? `Synced with Supabase. Keeping ${dbLocalPendingCount} local-only record(s)${
                dbPendingBreakdown ? ` (${formatUnsyncedBreakdown(dbPendingBreakdown)})` : ''
              } alongside cloud data. Click "Migrate Local Data (Safe)" to copy them to Supabase (insert-only — never overwrites or deletes existing rows).`
            : dbNeedsMigration
              ? 'Your Supabase database is connected and empty. Migrate your existing browser records safely (insert-only — never overwrites or deletes existing rows).'
              : dbStatus?.connected
                ? `Synced records: ${state.customers.length} customers, ${state.products.length} products, ${state.bills.length} bills, ${state.ledger.length} ledger entries.${
                    dbLastSyncedAt
                      ? ` Last synced: ${new Date(dbLastSyncedAt).toLocaleTimeString()}.`
                      : ''
                  }`
                : dbStatus?.message ||
                  'Changes are saved locally in this browser until the database is reachable.'}
        </p>

        <div className="mt-4 flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => {
              setDbMsg('Syncing latest records from Supabase...');
              void refreshDbState().then(() => {
                setDbMsg('');
              });
            }}
            disabled={!isOnline || dbSyncing}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#e4e1d8] bg-[#faf9f5] px-4 py-2 text-xs font-bold text-[#18221e] hover:bg-[#f1efe8] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${dbSyncing ? 'animate-spin' : ''}`} />
            Sync from Database
          </button>
          <button
            type="button"
            onClick={() => void handleMigrateToDb()}
            disabled={!isOnline || !dbStatus?.connected || dbSyncing}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#0f5f51] px-4 py-2 text-xs font-bold text-white hover:bg-[#0b4a3f] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
            Migrate Local Data (Safe)
          </button>
        </div>

        {(dbMsg || dbSyncError) && (
          <p className={`mt-3 text-xs font-semibold ${dbSyncError && !dbMsg ? 'text-rose-700' : 'text-[#0b4a3f]'}`}>
            {dbMsg || dbSyncError}
          </p>
        )}
      </div>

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
