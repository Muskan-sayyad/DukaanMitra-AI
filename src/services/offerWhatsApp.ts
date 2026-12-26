import { formatINR } from '../store/calculations';
import type { Customer, LangCode, OfferSendStatus, SmartOffer } from '../types/domain';
import { normalizePhone } from '../utils/customerMatcher';
import { buildWhatsAppLink } from './whatsapp';

const VALID_INDIAN_MOBILE_RE = /^[6-9]\d{9}$/;

export interface PhoneValidationResult {
  valid: boolean;
  normalized: string;
  display: string;
  error?: string;
}

/**
 * Validates and normalizes an Indian mobile number locally (never sent to Gemini).
 */
export function validateWhatsAppPhone(rawPhone?: string | null): PhoneValidationResult {
  if (!rawPhone || !rawPhone.trim()) {
    return {
      valid: false,
      normalized: '',
      display: 'No phone number',
      error: 'Phone number is missing. Add a valid 10-digit mobile number in Customers before sending.',
    };
  }

  const normalized = normalizePhone(rawPhone);
  if (!VALID_INDIAN_MOBILE_RE.test(normalized)) {
    return {
      valid: false,
      normalized: '',
      display: rawPhone.trim(),
      error: 'Enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).',
    };
  }

  return {
    valid: true,
    normalized,
    display: `+91 ${normalized}`,
  };
}

/**
 * Explicitly restricts tracking statuses to facts verifiable locally.
 * Never allows 'delivered' or 'read' without a verified WhatsApp Business API.
 */
export function isAllowedOfferSendStatus(status: string): status is OfferSendStatus {
  return status === 'prepared' || status === 'whatsapp_opened';
}

export function canTriggerWhatsAppSend(params: {
  phone?: string | null;
  message?: string | null;
  approved: boolean;
}): { allowed: boolean; reason?: string } {
  if (!params.approved) {
    return {
      allowed: false,
      reason: 'Shopkeeper approval is required before opening WhatsApp.',
    };
  }

  const phoneCheck = validateWhatsAppPhone(params.phone);
  if (!phoneCheck.valid) {
    return { allowed: false, reason: phoneCheck.error };
  }

  if (!params.message || !params.message.trim()) {
    return { allowed: false, reason: 'Offer message cannot be empty.' };
  }

  return { allowed: true };
}

/**
 * Builds a personalized WhatsApp message strictly from verified offer details.
 * Never invents discounts, benefits, or expiry dates.
 */
export function buildPersonalizedOfferMessage(params: {
  shopName: string;
  customer: Pick<Customer, 'name' | 'preferredLanguage'>;
  offer: SmartOffer;
  language?: LangCode;
}): string {
  const { shopName, customer, offer } = params;
  const lang: LangCode = params.language ?? customer.preferredLanguage ?? 'en';
  const itemsList = offer.items
    .map((item) => `${item.quantity} ${item.unit} ${item.productName}`)
    .join(', ');
  const priceText = formatINR(offer.offerPrice);
  const regularText = formatINR(offer.originalTotal);
  const hasDiscount = offer.discountAmount > 0 && offer.discountPct > 0;
  const savingsText = hasDiscount
    ? `${formatINR(offer.discountAmount)} (${offer.discountPct}% off)`
    : '';
  const hasValidity = Boolean(offer.validUntil);
  const bundlesNote =
    typeof offer.maxBundlesInStock === 'number' && offer.maxBundlesInStock > 0
      ? `${offer.maxBundlesInStock}`
      : '';

  if (lang === 'te') {
    const lines = [
      `నమస్కారం ${customer.name} గారు,`,
      `${shopName} నుండి మీకోసం ప్రత్యేక ఆఫర్: *${offer.title}*`,
      `వస్తువులు: ${itemsList}`,
      hasDiscount
        ? `ఆఫర్ ధర: ${priceText} (సాధారణ ధర ${regularText}, ఆదా: ${savingsText})`
        : `ధర: ${priceText}`,
      hasValidity ? `చెల్లుబాటు: ${offer.validUntil} వరకు` : null,
      bundlesNote
        ? `షరతు: స్టాక్ ఉన్నంత వరకు మాత్రమే (${bundlesNote} బండిల్స్ అందుబాటులో ఉన్నాయి).`
        : 'షరతు: స్టాక్ ఉన్నంత వరకు మాత్రమే.',
      `మరిన్ని వివరాలకు మా షాప్‌ను సందర్శించండి.`,
    ];
    return lines.filter(Boolean).join('\n');
  }

  if (lang === 'hi') {
    const lines = [
      `नमस्ते ${customer.name} जी,`,
      `${shopName} की ओर से आपके लिए खास ऑफ़र: *${offer.title}*`,
      `सामान: ${itemsList}`,
      hasDiscount
        ? `ऑफ़र कीमत: ${priceText} (सामान्य कीमत ${regularText}, बचत: ${savingsText})`
        : `कीमत: ${priceText}`,
      hasValidity ? `वैधता: ${offer.validUntil} तक` : null,
      bundlesNote
        ? `शर्त: केवल स्टॉक रहने तक (${bundlesNote} बंडल उपलब्ध)।`
        : 'शर्त: केवल स्टॉक रहने तक।',
      `अधिक जानकारी के लिए हमारी दुकान पर आइए।`,
    ];
    return lines.filter(Boolean).join('\n');
  }

  const lines = [
    `Namaste ${customer.name},`,
    `Special offer from ${shopName}: *${offer.title}*`,
    `Items: ${itemsList}`,
    hasDiscount
      ? `Offer Price: ${priceText} (Regular: ${regularText}, Save: ${savingsText})`
      : `Price: ${priceText}`,
    hasValidity ? `Valid until: ${offer.validUntil}` : null,
    bundlesNote
      ? `Terms: Valid while stocks last (${bundlesNote} bundle(s) available).`
      : 'Terms: Valid while stocks last.',
    `Visit our shop to claim this offer.`,
  ];
  return lines.filter(Boolean).join('\n');
}

export function buildOfferWhatsAppUrl(params: {
  phone?: string | null;
  message?: string | null;
}): { ok: true; url: string; normalizedPhone: string } | { ok: false; error: string } {
  const phoneCheck = validateWhatsAppPhone(params.phone);
  if (!phoneCheck.valid) {
    return { ok: false, error: phoneCheck.error || 'Invalid phone number.' };
  }

  const trimmed = (params.message ?? '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Offer message cannot be empty.' };
  }

  return {
    ok: true,
    url: buildWhatsAppLink(phoneCheck.normalized, trimmed),
    normalizedPhone: phoneCheck.normalized,
  };
}

/**
 * Opens the official WhatsApp click-to-chat URL safely in a new tab/window.
 * Reports popup blocking clearly instead of pretending it succeeded.
 */
export function openWhatsAppUrl(
  url: string,
  opener?: (url: string, target: string, features: string) => Window | null,
): { opened: boolean; error?: string } {
  const openFn =
    opener ??
    (typeof window !== 'undefined' && typeof window.open === 'function'
      ? window.open.bind(window)
      : null);

  if (!openFn) {
    return {
      opened: false,
      error: 'Unable to open WhatsApp automatically in this browser. Use the direct link below.',
    };
  }

  try {
    const win = openFn(url, '_blank', 'noopener,noreferrer');
    if (!win) {
      return {
        opened: false,
        error:
          'Popup was blocked by your browser. Allow popups or tap "Open WhatsApp Directly" below, then press Send inside WhatsApp.',
      };
    }
    return { opened: true };
  } catch {
    return {
      opened: false,
      error: 'WhatsApp could not be opened. Use the direct link below and press Send inside WhatsApp.',
    };
  }
}

export function getOfferPreparedAnnouncement(customerName: string, lang: LangCode): string {
  if (lang === 'te') {
    return `${customerName} కోసం ఆఫర్ సందేశం సిద్ధం చేయబడింది.`;
  }
  if (lang === 'hi') {
    return `${customerName} के लिए ऑफ़र संदेश तैयार कर दिया गया है।`;
  }
  return `Offer message prepared for ${customerName}. Please review and approve before opening WhatsApp.`;
}

export function getOfferOpenedAnnouncement(customerName: string, lang: LangCode): string {
  if (lang === 'te') {
    return `${customerName} కోసం WhatsApp తెరవబడింది. పంపడానికి WhatsApp లో సెండ్ బటన్ నొక్కండి.`;
  }
  if (lang === 'hi') {
    return `${customerName} के लिए WhatsApp खुल गया है। भेजने के लिए WhatsApp में Send दबाएं।`;
  }
  return `WhatsApp opened for ${customerName}. Press Send inside WhatsApp to complete sending.`;
}
