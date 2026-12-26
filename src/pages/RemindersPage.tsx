import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Edit3,
  ExternalLink,
  Loader2,
  MessageCircle,
  Sparkles,
} from 'lucide-react';
import { LANG_META } from '../data/translations';
import { generateReminderWithAI } from '../services/api';
import {
  buildFallbackReminderTemplate,
  buildValidatedWhatsAppReminderLink,
} from '../services/whatsapp';
import {
  formatINR,
  getCustomerBalance,
  getCustomerOldestPendingDays,
} from '../store/calculations';
import { useShop } from '../store/ShopContext';
import type { LangCode } from '../types/domain';
import { OFFLINE_AI_MESSAGE } from '../utils/connectivity';

interface RemindersPageProps {
  initialCustomerId?: string | null;
  onEditCustomer?: (customerId: string) => void;
}

export const RemindersPage: React.FC<RemindersPageProps> = ({
  initialCustomerId,
  onEditCustomer,
}) => {
  const { state, isOnline } = useShop();

  const dueCustomers = useMemo(() => {
    return state.customers
      .map((customer) => ({
        customer,
        balance: getCustomerBalance(customer.id, state.ledger),
        overdueDays: getCustomerOldestPendingDays(customer.id, state.ledger),
        recentItems: state.bills
          .filter((b) => b.customerId === customer.id)
          .slice(0, 2)
          .flatMap((b) => b.items.map((i) => i.productName))
          .slice(0, 4),
      }))
      .filter((r) => r.balance > 0)
      .sort((a, b) => b.overdueDays - a.overdueDays || b.balance - a.balance);
  }, [state.customers, state.ledger, state.bills]);

  const [selectedId, setSelectedId] = useState<string>(
    initialCustomerId && dueCustomers.some((r) => r.customer.id === initialCustomerId)
      ? initialCustomerId
      : dueCustomers[0]?.customer.id ?? '',
  );
  const [remLang, setRemLang] = useState<LangCode>('te');
  const [tone, setTone] = useState<'polite' | 'friendly' | 'firm'>('polite');
  const [message, setMessage] = useState('');
  const [loadingAI, setLoadingAI] = useState(false);
  const [aiError, setAiError] = useState('');
  const [copied, setCopied] = useState(false);

  const active = dueCustomers.find((r) => r.customer.id === selectedId) ?? dueCustomers[0] ?? null;
  const activeReminderLink = active
    ? buildValidatedWhatsAppReminderLink(active.customer.phone, message)
    : null;

  useEffect(() => {
    if (!active) {
      setMessage('');
      return;
    }
    setRemLang(active.customer.preferredLanguage);
    setMessage(
      buildFallbackReminderTemplate({
        shopName: state.settings.shopName,
        upiId: state.settings.upiId,
        customerName: active.customer.name,
        balance: active.balance,
        overdueDays: active.overdueDays,
        language: active.customer.preferredLanguage,
      }),
    );
    setAiError('');
  }, [active?.customer.id, state.settings.shopName, state.settings.upiId]);

  const applyTemplate = (targetLang: LangCode) => {
    if (!active) return;
    setRemLang(targetLang);
    setMessage(
      buildFallbackReminderTemplate({
        shopName: state.settings.shopName,
        upiId: state.settings.upiId,
        customerName: active.customer.name,
        balance: active.balance,
        overdueDays: active.overdueDays,
        language: targetLang,
      }),
    );
  };

  const handleGenerateAI = async () => {
    if (!active) return;
    if (!isOnline) {
      setAiError(OFFLINE_AI_MESSAGE);
      return;
    }
    setLoadingAI(true);
    setAiError('');
    try {
      const res = await generateReminderWithAI({
        shopName: state.settings.shopName,
        upiId: state.settings.upiId,
        customerName: active.customer.name,
        balance: active.balance,
        overdueDays: active.overdueDays,
        recentItems: active.recentItems,
        language: remLang,
        tone,
      });
      setMessage(res.message);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Could not generate AI reminder.');
    } finally {
      setLoadingAI(false);
    }
  };

  const handleCopy = async () => {
    if (!message) return;
    await navigator.clipboard.writeText(message);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-[#18221e]">
          Payment Reminders
        </h1>
        <p className="text-sm text-[#5a6761]">
          Send polite WhatsApp reminders in Telugu, Hindi, or English with exact pending balances
          and your UPI ID.
        </p>
      </div>

      {dueCustomers.length === 0 ? (
        <div className="rounded-3xl border border-[#e4e1d8] bg-white p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e6f2ef] text-[#0f5f51]">
            <Check className="h-6 w-6" />
          </div>
          <h2 className="mt-3 text-lg font-bold text-[#18221e]">No pending balances!</h2>
          <p className="mt-1 text-sm text-[#5a6761]">Every customer account is settled right now.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Due List */}
          <div className="space-y-2.5 lg:col-span-5">
            {dueCustomers.map((row) => {
              const isSelected = active?.customer.id === row.customer.id;
              const phoneCheck = buildValidatedWhatsAppReminderLink(row.customer.phone, '');
              return (
                <button
                  key={row.customer.id}
                  type="button"
                  onClick={() => setSelectedId(row.customer.id)}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-2xl border p-4 text-left transition ${
                    isSelected
                      ? 'border-[#0f5f51] bg-white shadow-sm ring-2 ring-[#0f5f51]/15'
                      : 'border-[#e4e1d8] bg-white hover:border-[#0f5f51]/40'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-bold text-[#18221e]">{row.customer.name}</div>
                    <div className="mt-0.5 text-xs text-[#5a6761]">
                      {phoneCheck.ok ? `+91 ${phoneCheck.normalizedPhone}` : 'No valid phone'} •{' '}
                      {LANG_META[row.customer.preferredLanguage].nativeLabel}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-base font-extrabold text-[#ea580c]">
                      {formatINR(row.balance)}
                    </div>
                    <div className="text-[11px] font-semibold text-[#c2410c]">
                      {row.overdueDays > 0 ? `${row.overdueDays} days old` : 'Due today'}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Composer */}
          {active && (
            <div className="rounded-2xl border border-[#e4e1d8] bg-white p-5 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#efede6] pb-4">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wide text-[#5a6761]">
                    Reminder for
                  </div>
                  <div className="text-xl font-extrabold text-[#18221e]">
                    {active.customer.name}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs font-semibold text-[#5a6761]">Pending Balance</div>
                  <div className="text-2xl font-extrabold text-[#ea580c]">
                    {formatINR(active.balance)}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <div>
                  <div className="mb-1 text-[11px] font-bold uppercase text-[#5a6761]">Language</div>
                  <div className="flex gap-1.5">
                    {(['te', 'hi', 'en'] as LangCode[]).map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => applyTemplate(code)}
                        className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-bold ${
                          remLang === code
                            ? 'bg-[#0f5f51] text-white'
                            : 'bg-[#f1efe8] text-[#5a6761]'
                        }`}
                      >
                        {LANG_META[code].nativeLabel}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1 text-[11px] font-bold uppercase text-[#5a6761]">AI Tone</div>
                  <select
                    value={tone}
                    onChange={(e) => setTone(e.target.value as 'polite' | 'friendly' | 'firm')}
                    className="rounded-xl border border-[#e4e1d8] bg-[#faf9f5] px-3 py-1.5 text-xs font-bold outline-none focus:border-[#0f5f51]"
                  >
                    <option value="polite">Polite &amp; Respectful</option>
                    <option value="friendly">Friendly Neighborhood</option>
                    <option value="firm">Gentle but Firm</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => void handleGenerateAI()}
                  disabled={loadingAI}
                  className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#ea580c] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#c2410c] disabled:opacity-60"
                >
                  {loadingAI ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Personalize with AI
                </button>
              </div>

              {aiError && (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                  {aiError} (You can still send or edit the ready-made template below.)
                </div>
              )}

              <div className="mt-4">
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-[#394540]">
                  <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                  WhatsApp Message Preview (Editable)
                </label>
                <textarea
                  rows={6}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full rounded-2xl border border-[#e4e1d8] bg-[#faf9f5] p-3.5 text-sm leading-relaxed text-[#18221e] outline-none focus:border-[#0f5f51]"
                />
              </div>

              {activeReminderLink && !activeReminderLink.ok && (
                <div
                  role="alert"
                  className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900"
                >
                  <span className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                    {activeReminderLink.error}
                  </span>
                  {onEditCustomer && (
                    <button
                      type="button"
                      onClick={() => onEditCustomer(active.customer.id)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-amber-700"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit Phone Number
                    </button>
                  )}
                </div>
              )}

              <div className="mt-4 flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#e4e1d8] bg-white px-4 py-2.5 text-sm font-bold text-[#18221e] hover:bg-[#f6f5f0]"
                >
                  {copied ? (
                    <>
                      <Check className="h-4 w-4 text-emerald-600" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      Copy Message
                    </>
                  )}
                </button>
                {activeReminderLink?.ok ? (
                  <a
                    href={activeReminderLink.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl bg-[#16a34a] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#15803d]"
                  >
                    <ExternalLink className="h-4 w-4" />
                    Open in WhatsApp
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    className="inline-flex cursor-not-allowed items-center gap-2 rounded-xl bg-[#cbd2ce] px-5 py-2.5 text-sm font-bold text-white opacity-80"
                  >
                    <ExternalLink className="h-4 w-4" />
                    Open in WhatsApp
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
