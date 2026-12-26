import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { LANG_META } from '../data/translations';
import { parseBillWithAI } from '../services/api';
import { isVoiceSupported, startVoiceRecognition } from '../services/voiceService';
import {
  buildBillItems,
  formatINR,
  getCustomerBalance,
  roundMoney,
} from '../store/calculations';
import { useShop } from '../store/ShopContext';
import type { LangCode, PaymentMode, VoiceLangCode } from '../types/domain';
import { OFFLINE_AI_MESSAGE } from '../utils/connectivity';
import {
  findExactNameMatches,
  findMatchingCustomer,
  findSimilarCustomerCandidates,
  isWalkInName,
  normalizeCustomerName,
  normalizePhone,
} from '../utils/customerMatcher';

const NEW_CUSTOMER_VALUE = '__new__';

interface DraftLine {
  key: string;
  productId: string;
  spokenName: string;
  quantity: number;
  note?: string;
}

const SAMPLE_COMMANDS: Array<{ lang: LangCode; label: string; text: string }> = [
  {
    lang: 'te',
    label: 'Telugu',
    text: 'రాజు గారికి రెండు కిలోల బియ్యం, ఒక లీటర్ నూనె, రెండు సబ్బులు ఖాతాలో రాయండి',
  },
  {
    lang: 'hi',
    label: 'Hindi',
    text: 'रमेश शर्मा के नाम 3 किलो चावल, आधा किलो दाल और 2 पैकेट नमक उधार लिख दो',
  },
  {
    lang: 'en',
    label: 'English',
    text: 'Add 2 kg sugar, 1 tea powder, and 4 biscuits for Priya Nair paid via UPI',
  },
];

export const VoiceBillPage: React.FC = () => {
  const { state, lang, isOnline, createBill } = useShop();
  const [voiceLang, setVoiceLang] = useState<VoiceLangCode>(LANG_META[lang].voiceCode);
  const [transcript, setTranscript] = useState('');
  const [interimText, setInterimText] = useState('');
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const stopRef = useRef<(() => void) | null>(null);

  const [parsing, setParsing] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiSummary, setAiSummary] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [source, setSource] = useState<'voice' | 'ai_text' | 'manual'>('manual');
  const [usedVoice, setUsedVoice] = useState(false);

  // Editable bill cart state
  const [customerId, setCustomerId] = useState<string>('');
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [customerMatchNote, setCustomerMatchNote] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash');
  const [discount, setDiscount] = useState('0');
  const [amountPaid, setAmountPaid] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [addProductId, setAddProductId] = useState<string>(state.products[0]?.id ?? '');
  const [savedNotice, setSavedNotice] = useState('');

  useEffect(() => {
    setVoiceLang(LANG_META[lang].voiceCode);
  }, [lang]);

  useEffect(() => {
    return () => {
      stopRef.current?.();
    };
  }, []);

  const toggleMic = () => {
    if (listening) {
      stopRef.current?.();
      stopRef.current = null;
      setListening(false);
      setInterimText('');
      return;
    }

    setVoiceError('');
    setSavedNotice('');
    setUsedVoice(true);

    const stop = startVoiceRecognition(voiceLang, {
      onTranscript: (finalText, interim) => {
        if (finalText) {
          setTranscript((prev) => {
            const base = prev.trim();
            if (!base) return finalText;
            return finalText.startsWith(base) ? finalText : `${base} ${finalText}`.trim();
          });
        }
        setInterimText(interim);
      },
      onError: (msg) => {
        setVoiceError(msg);
        setListening(false);
        setInterimText('');
      },
      onEnd: () => {
        setListening(false);
        setInterimText('');
      },
    });

    if (stop) {
      stopRef.current = stop;
      setListening(true);
    }
  };

  const handleParse = async (overrideText?: string) => {
    const text = (overrideText ?? transcript).trim();
    if (!text) return;

    if (listening) {
      stopRef.current?.();
      setListening(false);
      setInterimText('');
    }

    setWarnings([]);
    setAiSummary('');
    setSavedNotice('');

    if (!isOnline) {
      setAiError(OFFLINE_AI_MESSAGE);
      return;
    }

    setAiError('');
    setParsing(true);

    const apiLang: LangCode =
      voiceLang === 'te-IN' ? 'te' : voiceLang === 'hi-IN' ? 'hi' : 'en';

    try {
      const parsed = await parseBillWithAI({
        transcript: text,
        language: apiLang,
        products: state.products,
        customers: state.customers,
        ledger: state.ledger,
      });

      // Guard against fuzzy AI ID matches (e.g. AI returning "Hari" ID when user said "Harish").
      const aiCandidate = parsed.matchedCustomerId
        ? state.customers.find((c) => c.id === parsed.matchedCustomerId) ?? null
        : null;
      const aiIdMatchesExactName =
        aiCandidate !== null &&
        (!parsed.customerName.trim() ||
          normalizeCustomerName(aiCandidate.name) === normalizeCustomerName(parsed.customerName));
      const exactNameCandidates = findExactNameMatches(state.customers, parsed.customerName || null);

      const directMatch = aiIdMatchesExactName && aiCandidate
        ? { customer: aiCandidate, matchedBy: 'id' as const }
        : findMatchingCustomer(state.customers, {
            name: parsed.customerName || null,
          });

      if (exactNameCandidates.length > 1 && !directMatch) {
        setCustomerId(NEW_CUSTOMER_VALUE);
        setNewCustomerName(parsed.customerName.trim());
        setNewCustomerPhone('');
        setCustomerMatchNote(
          `Multiple existing customers share the name "${parsed.customerName.trim()}". Please select the right customer below or enter a phone number to register a new one.`,
        );
      } else if (directMatch) {
        setCustomerId(directMatch.customer.id);
        setNewCustomerName('');
        setNewCustomerPhone('');
        setCustomerMatchNote(
          `Matched existing customer: ${directMatch.customer.name} (${directMatch.matchedBy}).`,
        );
      } else if (parsed.customerName && !isWalkInName(parsed.customerName)) {
        setCustomerId(NEW_CUSTOMER_VALUE);
        setNewCustomerName(parsed.customerName.trim());
        setNewCustomerPhone('');
        setCustomerMatchNote(
          `New customer "${parsed.customerName.trim()}" detected — will be registered automatically when you save this bill.`,
        );
      } else {
        setCustomerId('');
        setNewCustomerName('');
        setNewCustomerPhone('');
        setCustomerMatchNote('');
      }

      setPaymentMode(parsed.paymentMode);
      setAiSummary(parsed.summary);
      setWarnings(parsed.warnings);
      setSource(usedVoice ? 'voice' : 'ai_text');

      if (parsed.paymentMode === 'split' && parsed.amountPaid > 0) {
        setAmountPaid(String(parsed.amountPaid));
      } else {
        setAmountPaid('');
      }

      setLines(
        parsed.items.map((item, idx) => ({
          key: `line-${Date.now()}-${idx}`,
          productId: item.productId,
          spokenName: item.spokenName,
          quantity: item.quantity,
          note: item.note,
        })),
      );
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Failed to parse bill command.');
    } finally {
      setParsing(false);
    }
  };

  const addManualLine = () => {
    const p = state.products.find((item) => item.id === addProductId);
    if (!p) return;
    setLines((prev) => {
      const existing = prev.find((l) => l.productId === p.id);
      if (existing) {
        return prev.map((l) =>
          l.productId === p.id ? { ...l, quantity: roundMoney(l.quantity + 1) } : l,
        );
      }
      return [
        ...prev,
        {
          key: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          productId: p.id,
          spokenName: p.name,
          quantity: 1,
        },
      ];
    });
  };

  const validSelections = lines
    .map((line) => {
      const product = state.products.find((p) => p.id === line.productId);
      return product && line.quantity > 0 ? { product, quantity: line.quantity } : null;
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const builtItems = buildBillItems(validSelections);
  const subtotal = roundMoney(builtItems.reduce((s, item) => s + item.lineTotal, 0));
  const totalCost = roundMoney(builtItems.reduce((s, item) => s + item.unitCost * item.quantity, 0));
  const discountNum = Math.min(subtotal, Math.max(0, Number(discount) || 0));
  const grandTotal = roundMoney(subtotal - discountNum);
  const estimatedProfit = roundMoney(grandTotal - totalCost);

  const computedPaid =
    paymentMode === 'credit'
      ? 0
      : paymentMode === 'split'
        ? Math.min(grandTotal, Math.max(0, Number(amountPaid) || 0))
        : grandTotal;
  const computedCredit = roundMoney(Math.max(0, grandTotal - computedPaid));

  const isNewCustomerMode = customerId === NEW_CUSTOMER_VALUE;
  const selectedCustomer =
    !isNewCustomerMode && customerId
      ? state.customers.find((c) => c.id === customerId) ?? null
      : null;

  const newCustomerExistingMatch = isNewCustomerMode
    ? findMatchingCustomer(state.customers, {
        name: newCustomerName,
        phone: newCustomerPhone,
      })
    : null;

  const ambiguousExactNameMatches =
    isNewCustomerMode && !normalizePhone(newCustomerPhone) && !newCustomerExistingMatch
      ? findExactNameMatches(state.customers, newCustomerName)
      : [];

  const similarCandidates =
    isNewCustomerMode && !newCustomerExistingMatch && ambiguousExactNameMatches.length === 0
      ? findSimilarCustomerCandidates(state.customers, newCustomerName)
      : [];

  const handleSaveBill = () => {
    if (builtItems.length === 0) return;

    let targetCustomerId: string | null = selectedCustomer?.id ?? null;
    let targetCustomerName = selectedCustomer?.name ?? 'Walk-in Customer';
    let targetCustomerPhone = selectedCustomer?.phone ?? '';

    if (isNewCustomerMode) {
      const trimmedName = newCustomerName.trim();
      if (!trimmedName || isWalkInName(trimmedName)) {
        setAiError('Please enter a valid customer name to register, or choose Walk-in Customer.');
        return;
      }
      const rawPhone = newCustomerPhone.trim();
      const normalizedPhone = normalizePhone(rawPhone);
      if (rawPhone && !normalizedPhone) {
        setAiError('Enter a valid 10-digit phone number, or leave the phone field blank.');
        return;
      }
      targetCustomerId = null;
      targetCustomerName = trimmedName;
      targetCustomerPhone = normalizedPhone;
    }

    const hasBillCustomer = Boolean(
      targetCustomerId || (isNewCustomerMode && !isWalkInName(targetCustomerName)),
    );

    if (computedCredit > 0 && !hasBillCustomer) {
      setAiError('Please select or register a customer before saving a credit / udhaar bill.');
      return;
    }

    setAiError('');
    const billLang: LangCode =
      voiceLang === 'te-IN' ? 'te' : voiceLang === 'hi-IN' ? 'hi' : 'en';

    const saveResult = createBill({
      customerId: targetCustomerId,
      customerName: targetCustomerName,
      customerPhone: targetCustomerPhone,
      items: builtItems,
      discount: discountNum,
      amountPaid: computedPaid,
      paymentMode,
      source,
      rawCommand: transcript.trim() || undefined,
      language: billLang,
    });

    const customerStatusText =
      saveResult.status === 'created'
        ? ` New customer "${saveResult.customerName}" registered!`
        : saveResult.status === 'matched'
          ? ` Linked to existing customer "${saveResult.customerName}".`
          : '';

    const paymentStatusText =
      computedCredit > 0 && hasBillCustomer
        ? ` ${formatINR(computedCredit)} added to ${saveResult.customerName}'s khata.`
        : ' Paid in full.';

    setSavedNotice(
      `Bill saved! Total ${formatINR(grandTotal)}.${customerStatusText}${paymentStatusText}`,
    );
    setLines([]);
    setTranscript('');
    setAiSummary('');
    setWarnings([]);
    setCustomerMatchNote('');
    setNewCustomerName('');
    setNewCustomerPhone('');
    setCustomerId('');
    setDiscount('0');
    setAmountPaid('');
    setUsedVoice(false);
    setSource('manual');
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-[#18221e]">
          Multilingual Voice Billing
        </h1>
        <p className="text-sm text-[#5a6761]">
          Speak or type naturally in Telugu, Hindi, or English. Gemini AI extracts items,
          quantities, customer, and payment mode for your review before saving.
        </p>
      </div>

      {savedNotice && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-[#e6f2ef] px-4 py-3 text-sm font-bold text-[#0b4a3f]">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          {savedNotice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Voice & Command Input Card */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-3xl border border-[#e4e1d8] bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-[#5a6761]">
                Speech Language
              </span>
              <div className="flex gap-1 rounded-xl bg-[#f1efe8] p-1">
                {(
                  [
                    { code: 'te-IN', label: 'తెలుగు' },
                    { code: 'hi-IN', label: 'हिन्दी' },
                    { code: 'en-IN', label: 'English' },
                  ] as Array<{ code: VoiceLangCode; label: string }>
                ).map((item) => (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => setVoiceLang(item.code)}
                    className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                      voiceLang === item.code
                        ? 'bg-white text-[#0b4a3f] shadow-sm'
                        : 'text-[#5a6761]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Big Voice Mic Button */}
            <div className="flex flex-col items-center py-4">
              <button
                type="button"
                onClick={toggleMic}
                className={`relative flex h-20 w-20 cursor-pointer items-center justify-center rounded-full text-white shadow-lg transition ${
                  listening
                    ? 'mic-pulse bg-[#ea580c]'
                    : 'bg-[#0f5f51] hover:bg-[#0b4a3f]'
                }`}
                aria-label={listening ? 'Stop recording' : 'Start voice command'}
              >
                {listening ? <MicOff className="h-8 w-8" /> : <Mic className="h-8 w-8" />}
              </button>
              <p className="mt-3 text-sm font-bold text-[#18221e]">
                {listening ? 'Listening... tap to stop' : 'Tap microphone & speak bill'}
              </p>
              {!isVoiceSupported() && (
                <p className="mt-1 text-center text-[11px] text-amber-700">
                  Tip: Chrome/Edge supports live mic. You can always type below.
                </p>
              )}
            </div>

            {voiceError && (
              <div className="mb-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                {voiceError}
              </div>
            )}

            <textarea
              rows={3}
              value={interimText ? `${transcript} ${interimText}`.trim() : transcript}
              onChange={(e) => {
                setTranscript(e.target.value);
                setInterimText('');
                setUsedVoice(false);
              }}
              placeholder="e.g. Raju gariki 2 kg rice, 1 L oil udhaar..."
              className="w-full rounded-2xl border border-[#e4e1d8] bg-[#faf9f5] p-3 text-sm outline-none focus:border-[#0f5f51]"
            />

            <button
              type="button"
              onClick={() => void handleParse()}
              disabled={parsing || !transcript.trim()}
              className="mt-3 flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[#ea580c] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#c2410c] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {parsing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Understanding with Gemini AI...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  Parse Bill with AI
                </>
              )}
            </button>

            {aiError && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{aiError}</span>
              </div>
            )}
          </div>

          {/* Try Sample Commands */}
          <div className="rounded-2xl border border-[#e4e1d8] bg-white p-4">
            <div className="mb-2 text-xs font-bold uppercase tracking-wide text-[#5a6761]">
              Try Sample Commands
            </div>
            <div className="space-y-2">
              {SAMPLE_COMMANDS.map((sample) => (
                <button
                  key={sample.lang}
                  type="button"
                  onClick={() => {
                    setVoiceLang(LANG_META[sample.lang].voiceCode);
                    setTranscript(sample.text);
                    setUsedVoice(false);
                  }}
                  className="w-full cursor-pointer rounded-xl border border-[#efede6] bg-[#faf9f5] px-3 py-2 text-left text-xs transition hover:border-[#0f5f51]/40"
                >
                  <span className="font-bold text-[#0f5f51]">{sample.label}: </span>
                  <span className="text-[#394540]">{sample.text}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Editable Draft Bill Cart */}
        <div className="space-y-4 lg:col-span-7">
          <div className="rounded-3xl border border-[#e4e1d8] bg-white p-5 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#efede6] pb-3">
              <div>
                <h2 className="text-lg font-extrabold text-[#18221e]">
                  Bill Draft (DM-{state.nextBillNumber})
                </h2>
                <p className="text-xs text-[#5a6761]">
                  Review or edit quantities manually before saving to your shop ledger.
                </p>
              </div>
              {aiSummary && (
                <span className="rounded-full bg-[#e6f2ef] px-3 py-1 text-[11px] font-bold text-[#0b4a3f]">
                  AI Parsed
                </span>
              )}
            </div>

            {aiSummary && (
              <div className="mb-3 rounded-xl bg-[#e6f2ef]/70 px-3.5 py-2 text-xs font-medium text-[#0b4a3f]">
                <strong>AI Note:</strong> {aiSummary}
              </div>
            )}

            {warnings.length > 0 && (
              <div className="mb-3 space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                {warnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Customer & Payment Mode */}
            <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#394540]">Customer</label>
                <select
                  value={customerId}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setCustomerId(nextVal);
                    setCustomerMatchNote('');
                    if (nextVal !== NEW_CUSTOMER_VALUE) {
                      setNewCustomerName('');
                      setNewCustomerPhone('');
                    }
                  }}
                  className="w-full rounded-xl border border-[#e4e1d8] bg-[#faf9f5] px-3 py-2 text-sm font-medium outline-none focus:border-[#0f5f51]"
                >
                  <option value="">Walk-in Customer (Cash/UPI)</option>
                  <option value={NEW_CUSTOMER_VALUE}>+ New Customer (Auto-register on save)</option>
                  {state.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (Due: {formatINR(getCustomerBalance(c.id, state.ledger))})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#394540]">Payment Mode</label>
                <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#f1efe8] p-1">
                  {(['cash', 'upi', 'credit', 'split'] as PaymentMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setPaymentMode(mode)}
                      className={`cursor-pointer rounded-lg py-1.5 text-xs font-bold capitalize transition ${
                        paymentMode === mode
                          ? mode === 'credit'
                            ? 'bg-[#ea580c] text-white'
                            : 'bg-[#0f5f51] text-white'
                          : 'text-[#5a6761]'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Customer Match Note & New Customer Registration Fields */}
            {customerMatchNote && !isNewCustomerMode && (
              <div className="mb-4 rounded-xl bg-[#e6f2ef]/70 px-3 py-2 text-xs font-semibold text-[#0b4a3f]">
                {customerMatchNote}
              </div>
            )}

            {isNewCustomerMode && (
              <div className="mb-4 space-y-2.5 rounded-2xl border border-[#0f5f51]/25 bg-[#f4faf8] p-3.5">
                <div className="text-xs font-bold text-[#0b4a3f]">
                  New Customer Details (saved automatically with this bill)
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-[#394540]">
                      Customer Name *
                    </label>
                    <input
                      type="text"
                      value={newCustomerName}
                      onChange={(e) => setNewCustomerName(e.target.value)}
                      placeholder="e.g. Suresh Reddy"
                      className="w-full rounded-xl border border-[#d6e4df] bg-white px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-[#394540]">
                      Phone Number (optional)
                    </label>
                    <input
                      type="tel"
                      value={newCustomerPhone}
                      onChange={(e) => setNewCustomerPhone(e.target.value)}
                      placeholder="10-digit mobile number"
                      className="w-full rounded-xl border border-[#d6e4df] bg-white px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                    />
                  </div>
                </div>

                {newCustomerExistingMatch && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <span>
                      Matches existing customer{' '}
                      <strong>{newCustomerExistingMatch.customer.name}</strong> (by{' '}
                      {newCustomerExistingMatch.matchedBy}). Saving will link this bill instead of
                      creating a duplicate.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomerId(newCustomerExistingMatch.customer.id);
                        setNewCustomerName('');
                        setNewCustomerPhone('');
                        setCustomerMatchNote(
                          `Linked to existing customer: ${newCustomerExistingMatch.customer.name}.`,
                        );
                      }}
                      className="cursor-pointer rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-700"
                    >
                      Use Existing
                    </button>
                  </div>
                )}

                {ambiguousExactNameMatches.length > 1 && (
                  <div className="space-y-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <div className="font-semibold">
                      Multiple existing customers match &ldquo;{newCustomerName.trim()}&rdquo; —
                      select the right customer or enter a phone number to add a new one:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ambiguousExactNameMatches.map((cand) => (
                        <button
                          key={cand.id}
                          type="button"
                          onClick={() => {
                            setCustomerId(cand.id);
                            setNewCustomerName('');
                            setNewCustomerPhone('');
                            setCustomerMatchNote(
                              `Selected existing customer: ${cand.name}${cand.phone ? ` (${cand.phone})` : ''}.`,
                            );
                          }}
                          className="cursor-pointer rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-700"
                        >
                          {cand.name}
                          {cand.phone ? ` • ${cand.phone}` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {similarCandidates.length > 0 && (
                  <div className="space-y-1.5 rounded-xl border border-[#e4e1d8] bg-white px-3 py-2 text-xs text-[#394540]">
                    <div className="font-semibold text-[#5a6761]">
                      Similar existing customer(s) — select one only if it&apos;s the same person:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {similarCandidates.slice(0, 4).map((cand) => (
                        <button
                          key={cand.id}
                          type="button"
                          onClick={() => {
                            setCustomerId(cand.id);
                            setNewCustomerName('');
                            setNewCustomerPhone('');
                            setCustomerMatchNote(`Selected existing customer: ${cand.name}.`);
                          }}
                          className="cursor-pointer rounded-full border border-[#0f5f51]/30 bg-[#e6f2ef] px-2.5 py-1 text-[11px] font-bold text-[#0b4a3f] hover:border-[#0f5f51]"
                        >
                          {cand.name}
                          {cand.phone ? ` (${cand.phone})` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Manual Quick Add Row */}
            <div className="mb-4 flex gap-2">
              <select
                value={addProductId}
                onChange={(e) => setAddProductId(e.target.value)}
                className="min-w-0 flex-1 rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
              >
                {state.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {formatINR(p.sellingPrice)}/{p.unit} (Stock: {p.stock})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={addManualLine}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl bg-[#0f5f51] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#0b4a3f]"
              >
                <Plus className="h-4 w-4" />
                Add
              </button>
            </div>

            {/* Line Items */}
            <div className="space-y-2">
              {lines.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#d8d4c8] py-10 text-center text-sm text-[#5a6761]">
                  Speak/parse a voice command or add items manually above.
                </div>
              ) : (
                lines.map((line) => {
                  const product = state.products.find((p) => p.id === line.productId);
                  const lineTotal = product ? roundMoney(product.sellingPrice * line.quantity) : 0;
                  return (
                    <div
                      key={line.key}
                      className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2.5 sm:flex-nowrap ${
                        product
                          ? 'border-[#efede6] bg-[#faf9f5]'
                          : 'border-amber-300 bg-amber-50'
                      }`}
                    >
                      <div className="min-w-[160px] flex-1">
                        <select
                          value={line.productId}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l) =>
                                l.key === line.key ? { ...l, productId: e.target.value } : l,
                              ),
                            )
                          }
                          className="w-full rounded-lg border border-[#e4e1d8] bg-white px-2 py-1 text-sm font-semibold outline-none"
                        >
                          <option value="">Select product for "{line.spokenName}"...</option>
                          {state.products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({formatINR(p.sellingPrice)}/{p.unit})
                            </option>
                          ))}
                        </select>
                        {!product && (
                          <div className="mt-0.5 text-[11px] font-semibold text-amber-800">
                            Spoken: "{line.spokenName}" — pick a matching item
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          step="0.25"
                          min="0.25"
                          value={line.quantity}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l) =>
                                l.key === line.key
                                  ? { ...l, quantity: Math.max(0, Number(e.target.value)) }
                                  : l,
                              ),
                            )
                          }
                          className="w-20 rounded-lg border border-[#e4e1d8] bg-white px-2 py-1 text-center text-sm font-bold"
                        />
                        <span className="w-12 text-xs font-medium text-[#5a6761]">
                          {product?.unit ?? '-'}
                        </span>
                      </div>

                      <div className="w-20 text-right text-sm font-extrabold text-[#18221e]">
                        {formatINR(lineTotal)}
                      </div>

                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                        className="cursor-pointer rounded-lg p-1 text-[#5a6761] hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Totals Summary */}
            {builtItems.length > 0 && (
              <div className="mt-5 space-y-2.5 border-t border-[#efede6] pt-4 text-sm">
                <div className="flex items-center justify-between text-[#5a6761]">
                  <span>Subtotal</span>
                  <span className="font-semibold text-[#18221e]">{formatINR(subtotal)}</span>
                </div>
                <div className="flex items-center justify-between text-[#5a6761]">
                  <span>Discount (₹)</span>
                  <input
                    type="number"
                    min="0"
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                    className="w-24 rounded-lg border border-[#e4e1d8] px-2 py-1 text-right text-sm font-semibold text-[#18221e]"
                  />
                </div>
                {paymentMode === 'split' && (
                  <div className="flex items-center justify-between text-[#5a6761]">
                    <span>Amount Paid Now (₹)</span>
                    <input
                      type="number"
                      min="0"
                      max={grandTotal}
                      value={amountPaid}
                      onChange={(e) => setAmountPaid(e.target.value)}
                      placeholder="0"
                      className="w-24 rounded-lg border border-[#e4e1d8] px-2 py-1 text-right text-sm font-semibold text-[#18221e]"
                    />
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-[#efede6] pt-2.5 text-lg font-extrabold">
                  <span>Grand Total</span>
                  <span className="text-[#0b4a3f]">{formatINR(grandTotal)}</span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="rounded-full bg-[#e6f2ef] px-2.5 py-1 font-bold text-[#0b4a3f]">
                    Estimated Shop Profit: {formatINR(estimatedProfit)} (
                    {grandTotal > 0 ? Math.round((estimatedProfit / grandTotal) * 100) : 0}%)
                  </span>
                  {computedCredit > 0 && (
                    <span className="rounded-full bg-[#fff2e8] px-2.5 py-1 font-bold text-[#c2410c]">
                      Added to Credit/Khata: {formatINR(computedCredit)}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleSaveBill}
                  className="mt-2 w-full cursor-pointer rounded-2xl bg-[#0f5f51] py-3.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-[#0b4a3f]"
                >
                  Save Bill &amp; Update Stock / Ledger
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
