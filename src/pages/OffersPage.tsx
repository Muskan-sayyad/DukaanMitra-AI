import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  Copy,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
  Tag,
  TrendingUp,
  Users,
  Volume2,
} from 'lucide-react';
import { OfferSendModal } from '../components/OfferSendModal';
import { LANG_META } from '../data/translations';
import { suggestOffersWithAI } from '../services/api';
import { formatINR, getProductMarginPct, getProductMarginRs } from '../store/calculations';
import { useShop } from '../store/ShopContext';
import type { LangCode, SmartOffer, SuggestOffersResponse } from '../types/domain';
import { OFFLINE_AI_MESSAGE } from '../utils/connectivity';
import { normalizePhone } from '../utils/customerMatcher';
import {
  buildCustomerOfferSummaries,
  getFastSellingProducts,
  getLoyalCustomers,
  getPendingRecoveryCustomers,
  getSlowMovingProducts,
} from '../utils/offerIntelligence';

const CATEGORY_LABELS: Record<string, string> = {
  payment_recovery: 'Payment Recovery',
  loyalty: 'Loyalty Reward',
  personalized: 'Personalized',
  slow_moving: 'Slow-Moving Stock',
  festival: 'Festival / Seasonal',
  repeat_purchase: 'Repeat Purchase',
  combo: 'Combo Bundle',
  bulk: 'Bulk Discount',
  clearance: 'Clearance',
};

export const OffersPage: React.FC = () => {
  const {
    state,
    lang,
    isOnline,
    announceSuccessAsync,
    voiceFeedbackEnabled,
    saveGeneratedOffers,
    setOfferReviewed,
  } = useShop();
  const [offerLang, setOfferLang] = useState<LangCode>(lang);
  const [result, setResult] = useState<SuggestOffersResponse | null>(() => {
    const saved = state.savedOffers ?? [];
    if (saved.length === 0) return null;
    return {
      strategySummary: 'Loaded saved smart offers from your shop history.',
      offers: saved,
    };
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [reviewedIds, setReviewedIds] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const o of state.savedOffers ?? []) {
      if (o.reviewed) initial[o.id] = true;
    }
    return initial;
  });
  const [sendModalOffer, setSendModalOffer] = useState<SmartOffer | null>(null);
  const sendLogs = state.offerSendLogs ?? [];

  // Real local inventory + customer intelligence (works completely offline too).
  const marginSnapshot = useMemo(() => {
    const analyzed = state.products.map((p) => ({
      product: p,
      marginRs: getProductMarginRs(p),
      marginPct: getProductMarginPct(p),
    }));
    const highMargin = [...analyzed].sort((a, b) => b.marginPct - a.marginPct).slice(0, 5);
    const slowMovers = getSlowMovingProducts(state.products, 5).map((p) => ({
      product: p,
      marginPct: getProductMarginPct(p),
    }));
    const fastSellers = getFastSellingProducts(state.products, 4);
    return { highMargin, slowMovers, fastSellers };
  }, [state.products]);

  const customerIntelligence = useMemo(() => {
    const summaries = buildCustomerOfferSummaries(state);
    const pendingRecovery = getPendingRecoveryCustomers(summaries);
    const loyal = getLoyalCustomers(summaries);
    return { summaries, pendingRecovery, loyal };
  }, [state]);

  const customersById = useMemo(
    () => new Map(state.customers.map((c) => [c.id, c])),
    [state.customers],
  );

  const visibleOffers = useMemo(() => {
    if (!result) return [];
    if (categoryFilter === 'all') return result.offers;
    return result.offers.filter((o) => o.type === categoryFilter);
  }, [result, categoryFilter]);

  const offerCategories = useMemo(() => {
    if (!result) return [];
    return Array.from(new Set(result.offers.map((o) => o.type)));
  }, [result]);

  const handleGenerate = async () => {
    if (!isOnline) {
      setError(OFFLINE_AI_MESSAGE);
      return;
    }
    setLoading(true);
    setError('');
    setCategoryFilter('all');
    try {
      const data = await suggestOffersWithAI({ state, language: offerLang });
      setResult(data);
      setReviewedIds({});
      if (data.offers.length > 0) {
        void saveGeneratedOffers(data.offers, offerLang);
        const msg =
          offerLang === 'hi'
            ? `${data.offers.length} सुरक्षित स्मार्ट ऑफ़र तैयार हैं। कृपया भेजने से पहले जांचें।`
            : offerLang === 'te'
              ? `${data.offers.length} లాభదాయక స్మార్ట్ ఆఫర్లు సిద్ధంగా ఉన్నాయి. దయచేసి సమీక్షించండి.`
              : `${data.offers.length} profit-verified smart offers are ready for your review.`;
        void announceSuccessAsync(msg, offerLang);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate smart offers.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 2000);
  };

  const toggleReviewed = (offerId: string) => {
    setReviewedIds((prev) => {
      const next = !prev[offerId];
      setOfferReviewed(offerId, next);
      return { ...prev, [offerId]: next };
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#18221e]">
            Smart Promotional Offers
          </h1>
          <p className="text-sm text-[#5a6761]">
            Uses customer balances, purchase history, stock, and real profit margins. Every AI
            offer is verified deterministically before you review it.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={offerLang}
            onChange={(e) => setOfferLang(e.target.value as LangCode)}
            className="rounded-xl border border-[#e4e1d8] bg-white px-3 py-2.5 text-sm font-semibold outline-none"
          >
            {(['en', 'hi', 'te'] as LangCode[]).map((code) => (
              <option key={code} value={code}>
                {LANG_META[code].nativeLabel}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={loading}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#ea580c] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#c2410c] disabled:opacity-60"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            Generate AI Offers
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Customer Intelligence Snapshot (Local, Privacy-Safe) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#e4e1d8] bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase text-[#5a6761]">
            <span>Recovery Targets</span>
            <Users className="h-4 w-4 text-[#ea580c]" />
          </div>
          <div className="mt-1 text-xl font-extrabold text-[#ea580c]">
            {customerIntelligence.pendingRecovery.length}
          </div>
          <div className="text-[11px] text-[#5a6761]">Customers with pending balance</div>
        </div>
        <div className="rounded-2xl border border-[#e4e1d8] bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase text-[#5a6761]">
            <span>Loyal Customers</span>
            <Sparkles className="h-4 w-4 text-[#0f5f51]" />
          </div>
          <div className="mt-1 text-xl font-extrabold text-[#0b4a3f]">
            {customerIntelligence.loyal.length}
          </div>
          <div className="text-[11px] text-[#5a6761]">Repeat buyers &amp; top spenders</div>
        </div>
        <div className="rounded-2xl border border-[#e4e1d8] bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase text-[#5a6761]">
            <span>Fast Sellers</span>
            <TrendingUp className="h-4 w-4 text-[#0f5f51]" />
          </div>
          <div className="mt-1 text-xl font-extrabold text-[#18221e]">
            {marginSnapshot.fastSellers.length}
          </div>
          <div className="truncate text-[11px] text-[#5a6761]">
            {marginSnapshot.fastSellers[0]?.name ?? 'No stocked items'}
          </div>
        </div>
        <div className="rounded-2xl border border-[#e4e1d8] bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase text-[#5a6761]">
            <span>Slow Movers</span>
            <Tag className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-1 text-xl font-extrabold text-[#18221e]">
            {marginSnapshot.slowMovers.length}
          </div>
          <div className="truncate text-[11px] text-[#5a6761]">
            {marginSnapshot.slowMovers[0]?.product.name ?? 'All moving well'}
          </div>
        </div>
      </div>

      {/* Real Local Cost & Margin Intelligence */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#e4e1d8] bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-[#0f5f51]" />
            <h2 className="text-sm font-extrabold uppercase tracking-wide text-[#18221e]">
              Highest Profit Margin Products
            </h2>
          </div>
          <div className="space-y-2">
            {marginSnapshot.highMargin.map(({ product, marginRs, marginPct }) => (
              <div
                key={product.id}
                className="flex items-center justify-between rounded-xl bg-[#faf9f5] px-3 py-2 text-sm"
              >
                <div>
                  <div className="font-bold text-[#18221e]">{product.name}</div>
                  <div className="text-[11px] text-[#5a6761]">
                    Cost {formatINR(product.costPrice)} → Sell {formatINR(product.sellingPrice)}
                  </div>
                </div>
                <span className="rounded-full bg-[#e6f2ef] px-2.5 py-0.5 text-xs font-extrabold text-[#0b4a3f]">
                  {marginPct}% ({formatINR(marginRs)})
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-[#e4e1d8] bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <Tag className="h-4 w-4 text-[#ea580c]" />
            <h2 className="text-sm font-extrabold uppercase tracking-wide text-[#18221e]">
              Slow-Moving Items (Bundle Candidates)
            </h2>
          </div>
          <div className="space-y-2">
            {marginSnapshot.slowMovers.map(({ product, marginPct }) => (
              <div
                key={product.id}
                className="flex items-center justify-between rounded-xl bg-[#faf9f5] px-3 py-2 text-sm"
              >
                <div>
                  <div className="font-bold text-[#18221e]">{product.name}</div>
                  <div className="text-[11px] text-[#5a6761]">
                    {product.stock} {product.unit} in stock • Margin {marginPct}%
                  </div>
                </div>
                <span className="rounded-full bg-[#fff2e8] px-2.5 py-0.5 text-xs font-bold text-[#c2410c]">
                  {product.unitsSold30d} sold / 30d
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* AI Generated Offers */}
      {result && (
        <div className="space-y-4">
          {result.strategySummary && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#0f5f51]/20 bg-[#e6f2ef] p-4 text-sm font-medium text-[#0b4a3f]">
              <div>
                <strong className="font-extrabold">AI Strategy:</strong> {result.strategySummary}
              </div>
              {(result.rejectedCount ?? 0) > 0 && (
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                  {result.rejectedCount} unsafe offer(s) blocked by profit/stock guardrail
                </span>
              )}
            </div>
          )}

          {offerCategories.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`cursor-pointer rounded-full px-3 py-1 text-xs font-bold ${
                  categoryFilter === 'all'
                    ? 'bg-[#0f5f51] text-white'
                    : 'border border-[#e4e1d8] bg-white text-[#5a6761]'
                }`}
              >
                All ({result.offers.length})
              </button>
              {offerCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`cursor-pointer rounded-full px-3 py-1 text-xs font-bold ${
                    categoryFilter === cat
                      ? 'bg-[#0f5f51] text-white'
                      : 'border border-[#e4e1d8] bg-white text-[#5a6761]'
                  }`}
                >
                  {CATEGORY_LABELS[cat] ?? cat}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {visibleOffers.map((offer) => {
              const isReviewed = Boolean(reviewedIds[offer.id]);
              const isAdjusted = offer.profitSafetyStatus === 'price_adjusted';
              const targetIds = offer.targetCustomerIds ?? [];

              return (
                <div
                  key={offer.id}
                  className={`flex flex-col rounded-3xl border bg-white p-5 shadow-sm transition ${
                    isReviewed ? 'border-[#0f5f51] ring-1 ring-[#0f5f51]/20' : 'border-[#e4e1d8]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-block rounded-full bg-[#fff2e8] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#c2410c]">
                          {CATEGORY_LABELS[offer.type] ?? offer.type}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            isAdjusted
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-[#e6f2ef] text-[#0b4a3f]'
                          }`}
                        >
                          <ShieldCheck className="h-3 w-3" />
                          {isAdjusted ? 'Price Adjusted' : 'Profit Safe'}
                        </span>
                      </div>
                      <h3 className="mt-1.5 text-lg font-extrabold text-[#18221e]">
                        {offer.title}
                      </h3>
                    </div>
                    <div className="shrink-0 rounded-xl bg-[#0f5f51] px-2.5 py-1 text-center text-white">
                      <div className="text-xs font-extrabold">{offer.discountPct}% OFF</div>
                    </div>
                  </div>

                  {/* Target Customers (Validated IDs, phone availability checked locally) */}
                  <div className="mt-3 space-y-1">
                    <div className="text-[11px] font-bold text-[#5a6761]">
                      Target: {offer.targetAudience}
                    </div>
                    {targetIds.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {targetIds.map((cid) => {
                          const cust = customersById.get(cid);
                          if (!cust) return null;
                          const hasPhone = normalizePhone(cust.phone).length === 10;
                          return (
                            <span
                              key={cid}
                              className="inline-flex items-center gap-1 rounded-full border border-[#e4e1d8] bg-[#faf9f5] px-2.5 py-0.5 text-[11px] font-semibold text-[#18221e]"
                            >
                              {cust.name}
                              <span
                                className={`text-[10px] ${
                                  hasPhone ? 'text-[#0f5f51]' : 'text-amber-700'
                                }`}
                              >
                                {hasPhone ? '• phone ready' : '• add phone'}
                              </span>
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="mt-3 space-y-1 rounded-xl bg-[#faf9f5] p-3 text-xs">
                    {offer.items.map((item) => (
                      <div key={`${offer.id}-${item.productId}`} className="flex justify-between">
                        <span className="font-semibold text-[#18221e]">
                          {item.quantity} {item.unit} × {item.productName}
                        </span>
                        <span className="text-[#5a6761]">
                          {formatINR(item.sellingPrice * item.quantity)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-[#efede6] p-3 text-center">
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-[#5a6761]">
                        Regular
                      </div>
                      <div className="text-sm font-bold text-[#7c8782] line-through">
                        {formatINR(offer.originalTotal)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-[#5a6761]">
                        Offer Price
                      </div>
                      <div className="text-base font-extrabold text-[#0b4a3f]">
                        {formatINR(offer.offerPrice)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-[#5a6761]">
                        Safe Profit
                      </div>
                      <div className="text-sm font-extrabold text-[#0f5f51]">
                        {formatINR(offer.estimatedProfit)} ({offer.profitMarginPct}%)
                      </div>
                    </div>
                  </div>

                  {offer.validUntil && (
                    <div className="mt-2.5 flex items-center gap-1.5 text-[11px] font-semibold text-[#5a6761]">
                      <CalendarDays className="h-3.5 w-3.5 text-[#0f5f51]" />
                      <span>
                        Valid {offer.validityDays ?? 7} day(s) • until {offer.validUntil}
                      </span>
                      {typeof offer.maxBundlesInStock === 'number' && (
                        <span>• {offer.maxBundlesInStock} bundle(s) in stock</span>
                      )}
                    </div>
                  )}

                  <p className="mt-2.5 text-xs leading-relaxed text-[#394540]">
                    <strong>Why suggested:</strong> {offer.reasoning}
                  </p>

                  {offer.estimatedBusinessBenefit && (
                    <p className="mt-1 text-[11px] font-semibold text-[#0b4a3f]">
                      {offer.estimatedBusinessBenefit}
                    </p>
                  )}

                  {offer.safetyNotes && offer.safetyNotes.length > 0 && (
                    <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-900">
                      {offer.safetyNotes.join(' ')}
                    </div>
                  )}

                  <div className="mt-3 rounded-xl border border-emerald-100 bg-[#f4faf8] p-3 text-xs text-[#18221e]">
                    {offer.promoMessage}
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setSendModalOffer(offer)}
                      className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#16a34a] px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#15803d]"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Send Offer
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleReviewed(offer.id)}
                      className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
                        isReviewed
                          ? 'bg-[#0f5f51] text-white'
                          : 'border border-[#e4e1d8] bg-[#faf9f5] text-[#18221e] hover:bg-[#e6f2ef]'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" />
                      {isReviewed ? 'Reviewed' : 'Review'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy(offer.id, offer.promoMessage)}
                      className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#e4e1d8] px-3 py-2 text-xs font-bold text-[#18221e] hover:bg-[#f6f5f0]"
                    >
                      {copiedId === offer.id ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Copied!
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy
                        </>
                      )}
                    </button>
                    {voiceFeedbackEnabled && (
                      <button
                        type="button"
                        onClick={() => {
                          void announceSuccessAsync(
                            `${offer.title}. ${offer.promoMessage}`,
                            offerLang,
                          ).then((res) => {
                            if (!res.spoken && res.message) {
                              setError(res.message);
                            }
                          });
                        }}
                        className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#e4e1d8] px-3 py-2 text-xs font-bold text-[#0b4a3f] hover:bg-[#e6f2ef]"
                        title="Read offer aloud"
                        aria-label="Read offer aloud"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="text-center text-[11px] font-medium text-[#5a6761]">
            Offers are never sent automatically. WhatsApp opens only after your explicit approval,
            and you must press Send inside WhatsApp.
          </p>
        </div>
      )}

      {/* Persisted Offer Send Activity Log */}
      {sendLogs.length > 0 && (
        <div className="rounded-2xl border border-[#e4e1d8] bg-white p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold uppercase tracking-wide text-[#5a6761]">
              Offer Activity Log ({sendLogs.length})
            </h2>
            <span className="text-[11px] font-medium text-[#5a6761]">
              Delivery/read receipts are never assumed without WhatsApp Business API.
            </span>
          </div>
          <div className="space-y-2">
            {sendLogs.slice(0, 10).map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#efede6] bg-[#faf9f5] px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-[#18221e]">
                    {log.offerTitle} → {log.customerName}
                  </div>
                  <div className="text-[11px] text-[#5a6761]">
                    +91 {log.phone} •{' '}
                    {new Date(log.openedAt ?? log.preparedAt).toLocaleString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase ${
                    log.status === 'whatsapp_opened'
                      ? 'bg-[#e6f2ef] text-[#0b4a3f]'
                      : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  {log.status === 'whatsapp_opened' ? 'WhatsApp Opened' : 'Prepared'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {sendModalOffer && (
        <OfferSendModal offer={sendModalOffer} onClose={() => setSendModalOffer(null)} />
      )}

      {!result && !loading && !error && (
        <div className="rounded-3xl border border-dashed border-[#d8d4c8] bg-white p-10 text-center">
          <Sparkles className="mx-auto h-8 w-8 text-[#ea580c]" />
          <h3 className="mt-3 text-base font-extrabold text-[#18221e]">
            Ready to boost sales, clear slow stock &amp; recover pending dues?
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-[#5a6761]">
            Click <strong>Generate AI Offers</strong> above to get profit-verified offers tailored
            to your live customer balances, purchase history, and inventory.
          </p>
        </div>
      )}
    </div>
  );
};
