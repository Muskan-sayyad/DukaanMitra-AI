import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  MessageCircle,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { LANG_META } from '../data/translations';
import {
  buildOfferWhatsAppUrl,
  buildPersonalizedOfferMessage,
  canTriggerWhatsAppSend,
  getOfferOpenedAnnouncement,
  getOfferPreparedAnnouncement,
  openWhatsAppUrl,
  validateWhatsAppPhone,
} from '../services/offerWhatsApp';
import { formatINR } from '../store/calculations';
import { useShop } from '../store/ShopContext';
import type { LangCode, OfferSendLog, SmartOffer } from '../types/domain';

interface OfferSendModalProps {
  offer: SmartOffer;
  onClose: () => void;
}

export const OfferSendModal: React.FC<OfferSendModalProps> = ({ offer, onClose }) => {
  const {
    state,
    announceSuccess,
    recordOfferPrepared,
    markOfferWhatsAppOpened,
  } = useShop();

  const initialSelectedIds = useMemo(() => {
    const suggested = (offer.targetCustomerIds ?? []).filter((cid) => {
      const cust = state.customers.find((c) => c.id === cid);
      return cust && validateWhatsAppPhone(cust.phone).valid;
    });
    if (suggested.length > 0) return suggested;
    const firstValid = state.customers.find((c) => validateWhatsAppPhone(c.phone).valid);
    return firstValid ? [firstValid.id] : [];
  }, [offer.targetCustomerIds, state.customers]);

  const [selectedIds, setSelectedIds] = useState<string[]>(initialSelectedIds);
  const [activeCustomerId, setActiveCustomerId] = useState<string>(initialSelectedIds[0] ?? '');
  const [draftMessages, setDraftMessages] = useState<Record<string, string>>({});
  const [draftLangs, setDraftLangs] = useState<Record<string, LangCode>>({});
  const [preparedLogs, setPreparedLogs] = useState<Record<string, OfferSendLog>>({});
  const [approvedByCustomer, setApprovedByCustomer] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(
    null,
  );
  const [fallbackUrl, setFallbackUrl] = useState<string>('');

  const activeCustomer = state.customers.find((c) => c.id === activeCustomerId) ?? null;
  const activePhone = validateWhatsAppPhone(activeCustomer?.phone);
  const activeLang: LangCode =
    (activeCustomer && draftLangs[activeCustomer.id]) ||
    activeCustomer?.preferredLanguage ||
    'en';

  const activeMessage = useMemo(() => {
    if (!activeCustomer) return '';
    if (Object.prototype.hasOwnProperty.call(draftMessages, activeCustomer.id)) {
      return draftMessages[activeCustomer.id];
    }
    return buildPersonalizedOfferMessage({
      shopName: state.settings.shopName,
      customer: activeCustomer,
      offer,
      language: activeLang,
    });
  }, [activeCustomer, activeLang, draftMessages, offer, state.settings.shopName]);

  const isApproved = Boolean(activeCustomer && approvedByCustomer[activeCustomer.id]);
  const sendCheck = canTriggerWhatsAppSend({
    phone: activeCustomer?.phone,
    message: activeMessage,
    approved: isApproved,
  });

  useEffect(() => {
    if (activeCustomerId && !selectedIds.includes(activeCustomerId)) {
      setActiveCustomerId(selectedIds[0] ?? '');
    } else if (!activeCustomerId && selectedIds.length > 0) {
      setActiveCustomerId(selectedIds[0]);
    }
  }, [selectedIds, activeCustomerId]);

  const toggleCustomer = (cid: string) => {
    const cust = state.customers.find((c) => c.id === cid);
    if (!cust) return;
    const phoneCheck = validateWhatsAppPhone(cust.phone);
    if (!phoneCheck.valid) {
      setFeedback({
        tone: 'err',
        text: `${cust.name}: ${phoneCheck.error}`,
      });
      return;
    }
    setFeedback(null);
    setFallbackUrl('');
    setSelectedIds((prev) =>
      prev.includes(cid) ? prev.filter((id) => id !== cid) : [...prev, cid],
    );
    if (!selectedIds.includes(cid)) {
      setActiveCustomerId(cid);
    }
  };

  const resetToTemplate = (targetLang: LangCode) => {
    if (!activeCustomer) return;
    setDraftLangs((prev) => ({ ...prev, [activeCustomer.id]: targetLang }));
    setDraftMessages((prev) => ({
      ...prev,
      [activeCustomer.id]: buildPersonalizedOfferMessage({
        shopName: state.settings.shopName,
        customer: activeCustomer,
        offer,
        language: targetLang,
      }),
    }));
    setApprovedByCustomer((prev) => ({ ...prev, [activeCustomer.id]: false }));
  };

  const handlePrepare = () => {
    if (!activeCustomer) return;
    if (!activePhone.valid) {
      setFeedback({ tone: 'err', text: activePhone.error ?? 'Invalid phone number.' });
      return;
    }
    if (!activeMessage.trim()) {
      setFeedback({ tone: 'err', text: 'Offer message cannot be empty.' });
      return;
    }

    const log = recordOfferPrepared({
      offerId: offer.id,
      offerTitle: offer.title,
      customerId: activeCustomer.id,
      customerName: activeCustomer.name,
      phone: activePhone.normalized,
      language: activeLang,
      message: activeMessage,
    });
    setPreparedLogs((prev) => ({ ...prev, [activeCustomer.id]: log }));
    setFeedback({
      tone: 'ok',
      text: `Offer prepared for ${activeCustomer.name}. Review the preview, check approval, and click Send via WhatsApp.`,
    });
    announceSuccess(getOfferPreparedAnnouncement(activeCustomer.name, activeLang), activeLang);
  };

  const handleSendWhatsApp = () => {
    if (!activeCustomer) return;
    if (!sendCheck.allowed) {
      setFeedback({ tone: 'err', text: sendCheck.reason ?? 'Cannot open WhatsApp yet.' });
      return;
    }

    const urlResult = buildOfferWhatsAppUrl({
      phone: activeCustomer.phone,
      message: activeMessage,
    });
    if (!urlResult.ok) {
      setFeedback({ tone: 'err', text: urlResult.error });
      return;
    }

    const baseLog =
      preparedLogs[activeCustomer.id] ??
      recordOfferPrepared({
        offerId: offer.id,
        offerTitle: offer.title,
        customerId: activeCustomer.id,
        customerName: activeCustomer.name,
        phone: urlResult.normalizedPhone,
        language: activeLang,
        message: activeMessage,
      });

    const openResult = openWhatsAppUrl(urlResult.url);
    if (!openResult.opened) {
      setFallbackUrl(urlResult.url);
      setPreparedLogs((prev) => ({ ...prev, [activeCustomer.id]: baseLog }));
      setFeedback({
        tone: 'warn',
        text: openResult.error ?? 'WhatsApp could not be opened automatically.',
      });
      return;
    }

    const updatedLog = markOfferWhatsAppOpened(baseLog, activeMessage);
    setPreparedLogs((prev) => ({ ...prev, [activeCustomer.id]: updatedLog }));
    setFallbackUrl('');
    setFeedback({
      tone: 'ok',
      text: `WhatsApp opened for ${activeCustomer.name} (${activePhone.display}). Press Send inside WhatsApp to complete sending — delivery is not verified automatically.`,
    });
    announceSuccess(getOfferOpenedAnnouncement(activeCustomer.name, activeLang), activeLang);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Review and Send WhatsApp Offer"
    >
      <div
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#efede6] pb-3.5">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#e6f2ef] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-[#0b4a3f]">
              <ShieldCheck className="h-3 w-3" />
              Shopkeeper Approval Required
            </div>
            <h2 className="mt-1.5 text-lg font-extrabold text-[#18221e]">
              Send Offer via WhatsApp
            </h2>
            <p className="text-xs text-[#5a6761]">
              {offer.title} • {formatINR(offer.offerPrice)}
              {offer.discountPct > 0 ? ` (${offer.discountPct}% off)` : ''}
              {offer.validUntil ? ` • Valid until ${offer.validUntil}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-full p-1.5 text-[#5a6761] hover:bg-[#f1efe8]"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Step 1: Select valid customer(s) */}
        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#394540]">
              1. Select Target Customer(s)
            </h3>
            <span className="text-[11px] font-semibold text-[#5a6761]">
              {selectedIds.length} selected
            </span>
          </div>

          <div className="grid max-h-40 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {state.customers.map((cust) => {
              const phoneCheck = validateWhatsAppPhone(cust.phone);
              const selected = selectedIds.includes(cust.id);
              const recommended = (offer.targetCustomerIds ?? []).includes(cust.id);
              return (
                <button
                  key={cust.id}
                  type="button"
                  onClick={() => toggleCustomer(cust.id)}
                  className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition ${
                    !phoneCheck.valid
                      ? 'cursor-not-allowed border-[#efede6] bg-[#f8f7f3] opacity-70'
                      : selected
                        ? 'cursor-pointer border-[#0f5f51] bg-[#e6f2ef]/80'
                        : 'cursor-pointer border-[#e4e1d8] bg-white hover:border-[#0f5f51]/50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-bold text-[#18221e]">
                      {cust.name}
                      {recommended && (
                        <span className="ml-1.5 rounded bg-[#fff2e8] px-1.5 py-0.5 text-[9px] font-extrabold text-[#c2410c]">
                          Suggested
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#5a6761]">
                      {phoneCheck.valid ? phoneCheck.display : 'Add phone number first'} •{' '}
                      {LANG_META[cust.preferredLanguage].nativeLabel}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      !phoneCheck.valid
                        ? 'bg-amber-100 text-amber-800'
                        : selected
                          ? 'bg-[#0f5f51] text-white'
                          : 'bg-[#f1efe8] text-[#5a6761]'
                    }`}
                  >
                    {!phoneCheck.valid ? 'No phone' : selected ? 'Selected' : 'Select'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active customer tabs when multiple selected */}
        {selectedIds.length > 1 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {selectedIds.map((cid) => {
              const cust = state.customers.find((c) => c.id === cid);
              if (!cust) return null;
              const isOpened = preparedLogs[cid]?.status === 'whatsapp_opened';
              return (
                <button
                  key={cid}
                  type="button"
                  onClick={() => {
                    setActiveCustomerId(cid);
                    setFallbackUrl('');
                  }}
                  className={`cursor-pointer rounded-full px-3 py-1 text-xs font-bold ${
                    activeCustomerId === cid
                      ? 'bg-[#0f5f51] text-white'
                      : 'border border-[#e4e1d8] bg-[#faf9f5] text-[#18221e]'
                  }`}
                >
                  {cust.name}
                  {isOpened ? ' ✓' : ''}
                </button>
              );
            })}
          </div>
        )}

        {/* Step 2 & 3: Message preview + Explicit approval */}
        {!activeCustomer ? (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-medium text-amber-900">
            Select at least one customer with a valid 10-digit Indian mobile number to preview and
            send this offer.
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="rounded-2xl border border-[#e4e1d8] bg-[#faf9f5] p-3.5 text-xs">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <span className="font-bold text-[#5a6761]">Recipient:</span>{' '}
                  <strong className="text-[#18221e]">{activeCustomer.name}</strong>
                </div>
                <div>
                  <span className="font-bold text-[#5a6761]">WhatsApp Number:</span>{' '}
                  <strong className="text-[#18221e]">{activePhone.display}</strong>
                </div>
                <div className="sm:col-span-2">
                  <span className="font-bold text-[#5a6761]">Offer:</span>{' '}
                  <strong className="text-[#18221e]">
                    {offer.title} — {formatINR(offer.offerPrice)}
                  </strong>
                  {offer.discountPct > 0 ? ` (Save ${formatINR(offer.discountAmount)})` : ''}
                  {offer.validUntil ? ` • Until ${offer.validUntil}` : ''}
                </div>
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-[#394540]">
                  <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                  2. Personalized Message (Editable)
                </label>
                <div className="flex items-center gap-1">
                  {(['te', 'hi', 'en'] as LangCode[]).map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => resetToTemplate(code)}
                      className={`cursor-pointer rounded-lg px-2 py-1 text-[11px] font-bold ${
                        activeLang === code
                          ? 'bg-[#0f5f51] text-white'
                          : 'bg-[#f1efe8] text-[#5a6761]'
                      }`}
                    >
                      {LANG_META[code].nativeLabel}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => resetToTemplate(activeLang)}
                    className="ml-1 inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#e4e1d8] bg-white px-2 py-1 text-[11px] font-semibold text-[#5a6761] hover:bg-[#f6f5f0]"
                    title="Reset message to verified template"
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>
                </div>
              </div>
              <textarea
                rows={7}
                value={activeMessage}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraftMessages((prev) => ({ ...prev, [activeCustomer.id]: val }));
                  setApprovedByCustomer((prev) => ({ ...prev, [activeCustomer.id]: false }));
                }}
                className="w-full rounded-2xl border border-[#e4e1d8] bg-white p-3.5 text-sm leading-relaxed text-[#18221e] outline-none focus:border-[#0f5f51]"
              />
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-[#e4e1d8] bg-[#f4faf8] p-3 text-xs text-[#18221e]">
              <input
                type="checkbox"
                checked={isApproved}
                onChange={(e) =>
                  setApprovedByCustomer((prev) => ({
                    ...prev,
                    [activeCustomer.id]: e.target.checked,
                  }))
                }
                className="mt-0.5 h-4 w-4 accent-[#0f5f51]"
              />
              <span>
                I have reviewed the recipient, offer details, and message. I understand WhatsApp
                will open in a new tab and <strong>I must press Send inside WhatsApp</strong>.
              </span>
            </label>

            {feedback && (
              <div
                role="status"
                className={`flex items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-xs font-medium ${
                  feedback.tone === 'ok'
                    ? 'border-emerald-200 bg-[#e6f2ef] text-[#0b4a3f]'
                    : feedback.tone === 'warn'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                }`}
              >
                {feedback.tone === 'ok' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            {fallbackUrl && (
              <a
                href={fallbackUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  const baseLog =
                    preparedLogs[activeCustomer.id] ??
                    recordOfferPrepared({
                      offerId: offer.id,
                      offerTitle: offer.title,
                      customerId: activeCustomer.id,
                      customerName: activeCustomer.name,
                      phone: activePhone.normalized,
                      language: activeLang,
                      message: activeMessage,
                    });
                  const updated = markOfferWhatsAppOpened(baseLog, activeMessage);
                  setPreparedLogs((prev) => ({ ...prev, [activeCustomer.id]: updated }));
                }}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#16a34a] bg-emerald-50 py-2.5 text-xs font-bold text-[#15803d]"
              >
                <ExternalLink className="h-4 w-4" />
                Open WhatsApp Directly
              </a>
            )}

            <div className="flex flex-wrap justify-end gap-2 border-t border-[#efede6] pt-3">
              <button
                type="button"
                onClick={handlePrepare}
                className="cursor-pointer rounded-xl border border-[#e4e1d8] bg-[#faf9f5] px-4 py-2.5 text-xs font-bold text-[#18221e] hover:bg-[#f1efe8]"
              >
                Save as Prepared
              </button>
              <button
                type="button"
                onClick={handleSendWhatsApp}
                disabled={!sendCheck.allowed}
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#16a34a] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#15803d] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ExternalLink className="h-4 w-4" />
                Send via WhatsApp
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
