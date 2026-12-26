import { formatINR, roundMoney } from '../store/calculations';
import type { LangCode } from '../types/domain';

export type PaymentSettlementKind = 'partial' | 'full' | 'overpayment';

export interface PaymentOutcome {
  valid: boolean;
  previousBalance: number;
  paymentAmount: number;
  remainingBalance: number;
  overpaymentAmount: number;
  kind: PaymentSettlementKind | null;
}

export interface PaymentAlert {
  id: string;
  customerId: string;
  customerName: string;
  previousBalance: number;
  paymentAmount: number;
  remainingBalance: number;
  overpaymentAmount: number;
  paymentMode?: 'cash' | 'upi' | 'bank';
  kind: PaymentSettlementKind;
  language: LangCode;
  displayTitle: string;
  displayMessage: string;
  speechText: string;
  createdAt: string;
}

/**
 * Pure calculation determining whether a manually recorded payment is valid,
 * partial, full settlement, or exceeds the previous outstanding balance.
 */
export function calculatePaymentOutcome(params: {
  previousBalance: number;
  paymentAmount: number;
}): PaymentOutcome {
  const prevRaw = params.previousBalance;
  const paidRaw = params.paymentAmount;

  if (
    !Number.isFinite(paidRaw) ||
    !Number.isFinite(prevRaw) ||
    roundMoney(paidRaw) <= 0
  ) {
    return {
      valid: false,
      previousBalance: Number.isFinite(prevRaw) ? roundMoney(Math.max(0, prevRaw)) : 0,
      paymentAmount: 0,
      remainingBalance: Number.isFinite(prevRaw) ? roundMoney(Math.max(0, prevRaw)) : 0,
      overpaymentAmount: 0,
      kind: null,
    };
  }

  const previousBalance = roundMoney(Math.max(0, prevRaw));
  const paymentAmount = roundMoney(paidRaw);
  const diff = roundMoney(previousBalance - paymentAmount);
  const remainingBalance = diff > 0 ? diff : 0;
  const overpaymentAmount = diff < 0 ? roundMoney(Math.abs(diff)) : 0;

  let kind: PaymentSettlementKind;
  if (previousBalance > 0 && remainingBalance > 0) {
    kind = 'partial';
  } else if (overpaymentAmount > 0) {
    kind = 'overpayment';
  } else {
    kind = 'full';
  }

  return {
    valid: true,
    previousBalance,
    paymentAmount,
    remainingBalance,
    overpaymentAmount,
    kind,
  };
}

/**
 * Resolves which language a payment notification & voice alert should use:
 * 1. Explicit override chosen by the shopkeeper when recording the payment
 * 2. Customer's preferred language when useCustomerLanguage is enabled
 * 3. Shopkeeper's selected Settings language (default)
 */
export function resolvePaymentAnnouncementLanguage(params: {
  shopLanguage: LangCode;
  customerLanguage?: LangCode;
  explicitLanguage?: LangCode;
  useCustomerLanguage?: boolean;
}): LangCode {
  if (params.explicitLanguage) return params.explicitLanguage;
  if (params.useCustomerLanguage && params.customerLanguage) {
    return params.customerLanguage;
  }
  return params.shopLanguage;
}

function formatSpokenRupees(amount: number, lang: LangCode): string {
  const value = roundMoney(amount);
  const formatted = Number.isInteger(value) ? String(value) : value.toFixed(2);
  if (lang === 'hi') return `${formatted} रुपये`;
  if (lang === 'te') return `${formatted} రూపాయలు`;
  return `${formatted} rupees`;
}

/**
 * Builds both the visible notification copy and the spoken TTS script
 * in English, Hindi (Devanagari), or Telugu (Telugu script).
 */
export function buildPaymentAlert(params: {
  id: string;
  customerId: string;
  customerName: string;
  previousBalance: number;
  paymentAmount: number;
  paymentMode?: 'cash' | 'upi' | 'bank';
  language: LangCode;
  createdAt?: string;
}): PaymentAlert | null {
  const outcome = calculatePaymentOutcome({
    previousBalance: params.previousBalance,
    paymentAmount: params.paymentAmount,
  });
  if (!outcome.valid || !outcome.kind) {
    return null;
  }

  const name = params.customerName.trim() || 'Customer';
  const lang = params.language;
  const paidText = formatINR(outcome.paymentAmount);
  const prevText = formatINR(outcome.previousBalance);
  const remText = formatINR(outcome.remainingBalance);
  const extraText = formatINR(outcome.overpaymentAmount);

  const paidSpoken = formatSpokenRupees(outcome.paymentAmount, lang);
  const prevSpoken = formatSpokenRupees(outcome.previousBalance, lang);
  const remSpoken = formatSpokenRupees(outcome.remainingBalance, lang);
  const extraSpoken = formatSpokenRupees(outcome.overpaymentAmount, lang);

  let displayTitle = '';
  let displayMessage = '';
  let speechText = '';

  if (lang === 'hi') {
    if (outcome.kind === 'partial') {
      displayTitle = 'आंशिक भुगतान प्राप्त';
      displayMessage = `आंशिक भुगतान प्राप्त: ${name} ने ${paidText} दिए। बाकी बकाया: ${remText}।`;
      speechText = `आंशिक भुगतान प्राप्त। ${name} ने ${paidSpoken} दिए। बाकी बकाया ${remSpoken} है।`;
    } else if (outcome.kind === 'full') {
      displayTitle = 'पूरा भुगतान प्राप्त!';
      displayMessage = `पूरा भुगतान प्राप्त! ${name} ने ${prevText} का पूरा बकाया चुका दिया है।`;
      speechText = `पूरा भुगतान प्राप्त! ${name} ने ${prevSpoken} का पूरा बकाया चुका दिया है।`;
    } else if (outcome.previousBalance > 0) {
      displayTitle = 'पूरा भुगतान प्राप्त!';
      displayMessage = `पूरा भुगतान प्राप्त! ${name} ने ${paidText} दिए (${prevText} बकाया चुकता, ${extraText} अतिरिक्त)। बाकी बकाया: ₹0।`;
      speechText = `पूरा भुगतान प्राप्त! ${name} ने ${paidSpoken} दिए। ${prevSpoken} का पूरा बकाया चुकता हुआ और ${extraSpoken} अतिरिक्त जमा हैं।`;
    } else {
      displayTitle = 'भुगतान प्राप्त';
      displayMessage = `भुगतान प्राप्त: ${name} ने ${paidText} दिए। बाकी बकाया: ₹0।`;
      speechText = `भुगतान प्राप्त। ${name} ने ${paidSpoken} दिए। बाकी बकाया शून्य है।`;
    }
  } else if (lang === 'te') {
    if (outcome.kind === 'partial') {
      displayTitle = 'పాక్షిక చెల్లింపు అందింది';
      displayMessage = `పాక్షిక చెల్లింపు అందింది: ${name} ${paidText} చెల్లించారు. మిగిలిన బాకీ: ${remText}.`;
      speechText = `పాక్షిక చెల్లింపు అందింది. ${name} ${paidSpoken} చెల్లించారు. మిగిలిన బాకీ ${remSpoken}.`;
    } else if (outcome.kind === 'full') {
      displayTitle = 'మొత్తం బాకీ చెల్లించారు!';
      displayMessage = `మొత్తం బాకీ చెల్లించారు! ${name} ${prevText} మొత్తం బాకీని పూర్తిగా చెల్లించారు.`;
      speechText = `మొత్తం బాకీ చెల్లించారు! ${name} ${prevSpoken} మొత్తం బాకీని పూర్తిగా చెల్లించారు.`;
    } else if (outcome.previousBalance > 0) {
      displayTitle = 'మొత్తం బాకీ చెల్లించారు!';
      displayMessage = `మొత్తం బాకీ చెల్లించారు! ${name} ${paidText} చెల్లించారు (${prevText} బాకీ తీరింది, ${extraText} అదనంగా). మిగిలిన బాకీ: ₹0.`;
      speechText = `మొత్తం బాకీ చెల్లించారు! ${name} ${paidSpoken} చెల్లించారు. ${prevSpoken} బాకీ తీరింది, ${extraSpoken} అదనంగా నమోదైంది.`;
    } else {
      displayTitle = 'చెల్లింపు అందింది';
      displayMessage = `చెల్లింపు అందింది: ${name} ${paidText} చెల్లించారు. మిగిలిన బాకీ: ₹0.`;
      speechText = `చెల్లింపు అందింది. ${name} ${paidSpoken} చెల్లించారు. మిగిలిన బాకీ సున్నా.`;
    }
  } else {
    if (outcome.kind === 'partial') {
      displayTitle = 'Partial Payment Received';
      displayMessage = `Partial Payment Received: ${name} paid ${paidText}. Remaining balance: ${remText}.`;
      speechText = `Partial payment received. ${name} paid ${paidSpoken}. Remaining balance is ${remSpoken}.`;
    } else if (outcome.kind === 'full') {
      displayTitle = 'Payment Cleared!';
      displayMessage = `Payment Cleared! ${name} has cleared the entire pending balance of ${prevText}.`;
      speechText = `Payment cleared! ${name} has cleared the entire pending balance of ${prevSpoken}.`;
    } else if (outcome.previousBalance > 0) {
      displayTitle = 'Payment Cleared!';
      displayMessage = `Payment Cleared! ${name} paid ${paidText} (${prevText} cleared, ${extraText} extra). Remaining balance: ₹0.`;
      speechText = `Payment cleared! ${name} paid ${paidSpoken}. The ${prevSpoken} pending balance is cleared with ${extraSpoken} extra.`;
    } else {
      displayTitle = 'Payment Received';
      displayMessage = `Payment Received: ${name} paid ${paidText}. Remaining balance: ₹0.`;
      speechText = `Payment received. ${name} paid ${paidSpoken}. Remaining balance is zero.`;
    }
  }

  return {
    id: params.id,
    customerId: params.customerId,
    customerName: name,
    previousBalance: outcome.previousBalance,
    paymentAmount: outcome.paymentAmount,
    remainingBalance: outcome.remainingBalance,
    overpaymentAmount: outcome.overpaymentAmount,
    paymentMode: params.paymentMode,
    kind: outcome.kind,
    language: lang,
    displayTitle,
    displayMessage,
    speechText,
    createdAt: params.createdAt ?? new Date().toISOString(),
  };
}

/** Prepends a payment alert while guaranteeing no duplicate alert IDs exist in the list. */
export function appendUniqueAlert(
  list: PaymentAlert[],
  alert: PaymentAlert,
  maxItems = 20,
): PaymentAlert[] {
  if (list.some((item) => item.id === alert.id)) {
    return list;
  }
  return [alert, ...list].slice(0, maxItems);
}

/**
 * Pure idempotency guard ensuring each recorded payment entry ID is announced at most once.
 */
export function markAnnouncementIfNew(announcedIds: Set<string>, entryId: string): boolean {
  if (!entryId || announcedIds.has(entryId)) {
    return false;
  }
  announcedIds.add(entryId);
  return true;
}
