import React, { useState } from 'react';
import {
  BellRing,
  Bot,
  LayoutDashboard,
  LogOut,
  Menu,
  Mic,
  Package,
  Settings,
  Sparkles,
  Store,
  Users,
  Volume2,
  WifiOff,
  AlertTriangle,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { LANG_META, TRANSLATIONS } from '../data/translations';
import { useShop } from '../store/ShopContext';
import type { AppPage, LangCode } from '../types/domain';
import { getConnectivityState } from '../utils/connectivity';
import { PaymentNotifications } from './PaymentNotifications';
import { AiStatusBadge } from './StatusBadge';

interface LayoutProps {
  currentPage: AppPage;
  onNavigate: (page: AppPage) => void;
  children: React.ReactNode;
}

export const Layout: React.FC<LayoutProps> = ({ currentPage, onNavigate, children }) => {
  const { user, signOut } = useAuth();
  const {
    state,
    lang,
    setLang,
    isOnline,
    aiHealth,
    aiChecking,
    voiceFeedbackEnabled,
    lastAnnouncement,
    replayLastAnnouncement,
  } = useShop();
  const connectivity = getConnectivityState({ isOnline, checking: aiChecking, aiHealth });
  const [moreOpen, setMoreOpen] = useState(false);
  const t = TRANSLATIONS[lang];

  const navItems: Array<{ id: AppPage; label: string; icon: React.ReactNode; accent?: boolean }> = [
    { id: 'dashboard', label: t.nav.dashboard, icon: <LayoutDashboard className="h-[18px] w-[18px]" /> },
    {
      id: 'voice-bill',
      label: t.nav.voiceBill,
      icon: <Mic className="h-[18px] w-[18px]" />,
      accent: true,
    },
    { id: 'customers', label: t.nav.customers, icon: <Users className="h-[18px] w-[18px]" /> },
    { id: 'reminders', label: t.nav.reminders, icon: <BellRing className="h-[18px] w-[18px]" /> },
    { id: 'offers', label: t.nav.offers, icon: <Sparkles className="h-[18px] w-[18px]" /> },
    { id: 'ask-ai', label: t.nav.askAi, icon: <Bot className="h-[18px] w-[18px]" /> },
    { id: 'inventory', label: t.nav.inventory, icon: <Package className="h-[18px] w-[18px]" /> },
    { id: 'settings', label: t.nav.settings, icon: <Settings className="h-[18px] w-[18px]" /> },
  ];

  const mobileTabs: Array<{ id: AppPage; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: t.nav.dashboard, icon: <LayoutDashboard className="h-5 w-5" /> },
    { id: 'customers', label: t.nav.customers, icon: <Users className="h-5 w-5" /> },
    { id: 'voice-bill', label: t.nav.voiceBill, icon: <Mic className="h-5 w-5" /> },
    { id: 'ask-ai', label: t.nav.askAi, icon: <Bot className="h-5 w-5" /> },
  ];

  const handleSelect = (page: AppPage) => {
    onNavigate(page);
    setMoreOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#f6f5f0] text-[#18221e] lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-[#e4e1d8] lg:bg-white">
        <div className="flex items-center gap-3 border-b border-[#efede6] px-5 py-5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0f5f51] text-white shadow-sm">
            <Store className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-base font-extrabold tracking-tight text-[#0b4a3f]">
              {t.appName}
            </div>
            <div className="truncate text-[11px] font-medium text-[#5a6761]">{t.tagline}</div>
          </div>
        </div>

        <div className="px-4 pt-4">
          <div className="rounded-xl border border-[#eceae2] bg-[#faf9f5] px-3 py-2.5">
            <div className="truncate text-xs font-bold text-[#18221e]">{state.settings.shopName}</div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <AiStatusBadge isOnline={isOnline} health={aiHealth} checking={aiChecking} lang={lang} />
            </div>
          </div>
        </div>

        <nav className="mt-3 flex-1 space-y-1 overflow-y-auto px-3 py-2">
          {navItems.map((item) => {
            const active = currentPage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item.id)}
                className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition ${
                  active
                    ? item.accent
                      ? 'bg-[#ea580c] text-white shadow-sm'
                      : 'bg-[#0f5f51] text-white shadow-sm'
                    : item.accent
                      ? 'bg-[#fff2e8] text-[#c2410c] hover:bg-[#ffe5d2]'
                      : 'text-[#394540] hover:bg-[#f1efe8]'
                }`}
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#efede6] p-4">
          {lastAnnouncement && voiceFeedbackEnabled && (
            <button
              type="button"
              onClick={() => void replayLastAnnouncement()}
              className="mb-3 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#e4e1d8] bg-[#faf9f5] px-3 py-2 text-xs font-bold text-[#0b4a3f] transition hover:bg-[#e6f2ef]"
              title={lastAnnouncement.text}
            >
              <Volume2 className="h-3.5 w-3.5" />
              Replay Last Alert
            </button>
          )}
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#5a6761]">
            Language / భాష / भाषा
          </div>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#f1efe8] p-1">
            {(['en', 'hi', 'te'] as LangCode[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                className={`cursor-pointer rounded-lg py-1.5 text-xs font-bold transition ${
                  lang === code
                    ? 'bg-white text-[#0b4a3f] shadow-sm'
                    : 'text-[#5a6761] hover:text-[#18221e]'
                }`}
              >
                {code === 'en' ? 'EN' : code === 'hi' ? 'हि' : 'తె'}
              </button>
            ))}
          </div>

          {user && (
            <div className="mt-3 border-t border-[#efede6] pt-3">
              <div className="mb-1.5 truncate text-[11px] font-medium text-[#5a6761]" title={user.email ?? ''}>
                {user.email}
              </div>
              <button
                type="button"
                onClick={() => void signOut()}
                className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#e4e1d8] bg-[#faf9f5] px-3 py-2 text-xs font-bold text-[#394540] transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Header */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[#e4e1d8] bg-white/95 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0f5f51] text-white">
              <Store className="h-[18px] w-[18px]" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-extrabold text-[#0b4a3f]">{t.appName}</div>
              <div className="truncate text-[11px] text-[#5a6761]">{state.settings.shopName}</div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <AiStatusBadge isOnline={isOnline} health={aiHealth} checking={aiChecking} lang={lang} compact />
            <select
              aria-label="Language"
              value={lang}
              onChange={(e) => setLang(e.target.value as LangCode)}
              className="rounded-lg border border-[#e4e1d8] bg-[#f6f5f0] px-2 py-1 text-xs font-bold text-[#18221e]"
            >
              {(['en', 'hi', 'te'] as LangCode[]).map((code) => (
                <option key={code} value={code}>
                  {LANG_META[code].nativeLabel}
                </option>
              ))}
            </select>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-5 sm:px-6 lg:px-8 lg:pb-10 lg:pt-7">
          {connectivity === 'offline' && (
            <div
              role="status"
              className="mb-4 flex items-center gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900"
            >
              <WifiOff className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                <strong>OFFLINE</strong> — Local shop features available; AI temporarily unavailable.
              </span>
            </div>
          )}
          {connectivity === 'unavailable' && (
            <div
              role="status"
              className="mb-4 flex items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-800"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
              <span>
                <strong>AI SERVICE UNAVAILABLE</strong> — Internet exists, but Gemini/backend is unreachable. Local shop features continue working.
              </span>
            </div>
          )}
          {children}
        </main>
        <PaymentNotifications />
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-[#e4e1d8] bg-white/95 px-2 pb-safe backdrop-blur lg:hidden">
        <div className="grid grid-cols-5 items-center py-1.5">
          {mobileTabs.map((tab) => {
            const active = currentPage === tab.id;
            const isVoice = tab.id === 'voice-bill';
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelect(tab.id)}
                className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-semibold transition ${
                  isVoice
                    ? active
                      ? 'text-[#ea580c]'
                      : 'text-[#c2410c]'
                    : active
                      ? 'text-[#0f5f51]'
                      : 'text-[#5a6761]'
                }`}
              >
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-full ${
                    isVoice
                      ? 'bg-[#ea580c] text-white shadow-sm'
                      : active
                        ? 'bg-[#e6f2ef]'
                        : ''
                  }`}
                >
                  {tab.icon}
                </span>
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-semibold transition ${
              ['reminders', 'offers', 'inventory', 'settings'].includes(currentPage)
                ? 'text-[#0f5f51]'
                : 'text-[#5a6761]'
            }`}
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full">
              <Menu className="h-5 w-5" />
            </span>
            <span>{t.nav.more}</span>
          </button>
        </div>
      </nav>

      {/* Mobile "More" Drawer */}
      {moreOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40 lg:hidden" onClick={() => setMoreOpen(false)}>
          <div
            className="w-full rounded-t-3xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <span className="text-base font-bold text-[#18221e]">{t.appName}</span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="rounded-full p-1.5 text-[#5a6761] hover:bg-[#f1efe8]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {navItems
                .filter((i) => ['reminders', 'offers', 'inventory', 'settings'].includes(i.id))
                .map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item.id)}
                    className={`flex items-center gap-2.5 rounded-2xl border p-3.5 text-left text-sm font-semibold ${
                      currentPage === item.id
                        ? 'border-[#0f5f51] bg-[#e6f2ef] text-[#0b4a3f]'
                        : 'border-[#e4e1d8] bg-[#faf9f5] text-[#18221e]'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
