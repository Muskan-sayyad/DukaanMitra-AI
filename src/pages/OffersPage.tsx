import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  Sparkles,
  Tag,
  TrendingUp,
} from 'lucide-react';
import { LANG_META } from '../data/translations';
import { suggestOffersWithAI } from '../services/api';
import { formatINR, getProductMarginPct, getProductMarginRs } from '../store/calculations';
import { useShop } from '../store/ShopContext';
import type { LangCode, SuggestOffersResponse } from '../types/domain';

export const OffersPage: React.FC = () => {
  const { state, lang } = useShop();
  const [offerLang, setOfferLang] = useState<LangCode>(lang);
  const [result, setResult] = useState<SuggestOffersResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Real margin analysis runs 100% locally in TypeScript so shopkeeper always sees true numbers.
  const marginSnapshot = useMemo(() => {
    const analyzed = state.products.map((p) => ({
      product: p,
      marginRs: getProductMarginRs(p),
      marginPct: getProductMarginPct(p),
    }));
    const highMargin = [...analyzed].sort((a, b) => b.marginPct - a.marginPct).slice(0, 5);
    const slowMovers = [...analyzed]
      .sort((a, b) => a.product.unitsSold30d - b.product.unitsSold30d)
      .slice(0, 5);
    return { highMargin, slowMovers };
  }, [state.products]);

  const handleGenerate = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await suggestOffersWithAI({ state, language: offerLang });
      setResult(data);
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

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#18221e]">
            Smart Promotional Offers
          </h1>
          <p className="text-sm text-[#5a6761]">
            Uses your real cost prices, selling prices, stock, and 30-day sales velocity. Backend
            guardrails verify every AI offer stays profitable.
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
            <div className="rounded-2xl border border-[#0f5f51]/20 bg-[#e6f2ef] p-4 text-sm font-medium text-[#0b4a3f]">
              <strong className="font-extrabold">AI Strategy:</strong> {result.strategySummary}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {result.offers.map((offer) => (
              <div
                key={offer.id}
                className="flex flex-col rounded-3xl border border-[#e4e1d8] bg-white p-5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="inline-block rounded-full bg-[#fff2e8] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#c2410c]">
                      {offer.type}
                    </span>
                    <h3 className="mt-1.5 text-lg font-extrabold text-[#18221e]">{offer.title}</h3>
                  </div>
                  <div className="rounded-xl bg-[#0f5f51] px-2.5 py-1 text-center text-white">
                    <div className="text-xs font-extrabold">{offer.discountPct}% OFF</div>
                  </div>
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

                <p className="mt-3 text-xs leading-relaxed text-[#394540]">{offer.reasoning}</p>
                <p className="mt-1 text-[11px] font-semibold text-[#5a6761]">
                  Target: {offer.targetAudience}
                </p>

                <div className="mt-3 rounded-xl border border-emerald-100 bg-[#f4faf8] p-3 text-xs text-[#18221e]">
                  {offer.promoMessage}
                </div>

                <button
                  type="button"
                  onClick={() => void handleCopy(offer.id, offer.promoMessage)}
                  className="mt-3 inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#e4e1d8] py-2 text-xs font-bold text-[#18221e] hover:bg-[#f6f5f0]"
                >
                  {copiedId === offer.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      Promo Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy WhatsApp Promo
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {!result && !loading && !error && (
        <div className="rounded-3xl border border-dashed border-[#d8d4c8] bg-white p-10 text-center">
          <Sparkles className="mx-auto h-8 w-8 text-[#ea580c]" />
          <h3 className="mt-3 text-base font-extrabold text-[#18221e]">
            Ready to boost basket value &amp; clear slow stock?
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-[#5a6761]">
            Click <strong>Generate AI Offers</strong> above to ask Gemini for profitable kirana
            combos built directly from your live cost &amp; selling prices.
          </p>
        </div>
      )}
    </div>
  );
};
