import type { LangCode } from '../types/domain';
import { formatINR } from '../store/calculations';
import { normalizePhone } from '../utils/customerMatcher';

const VALID_INDIAN_MOBILE_RE = /^[6-9]\d{9}$/;

export const MISSING_REMINDER_PHONE_MESSAGE =
  'Add a valid phone number to send this reminder.';

export function buildValidatedWhatsAppReminderLink(
  phone: string | null | undefined,
  message: string,
):
  | { ok: true; url: string; normalizedPhone: string }
  | { ok: false; error: string } {
  const normalized = normalizePhone(phone);
  if (!VALID_INDIAN_MOBILE_RE.test(normalized)) {
    return {
      ok: false,
      error: MISSING_REMINDER_PHONE_MESSAGE,
    };
  }
  const encoded = encodeURIComponent(message);
  return {
    ok: true,
    url: `https://wa.me/91${normalized}?text=${encoded}`,
    normalizedPhone: normalized,
  };
}

export function buildFallbackReminderTemplate(params: {
  shopName: string;
  upiId: string;
  customerName: string;
  balance: number;
  overdueDays: number;
  language: LangCode;
}): string {
  const amount = formatINR(params.balance);
  const upiLineEn = params.upiId ? `\nUPI ID: ${params.upiId}` : '';
  const upiLineHi = params.upiId ? `\nUPI ID: ${params.upiId}` : '';
  const upiLineTe = params.upiId ? `\nUPI ID: ${params.upiId}` : '';

  if (params.language === 'te') {
    const daysText = params.overdueDays > 0 ? ` (${params.overdueDays} రోజుల నుండి)` : '';
    return `నమస్కారం ${params.customerName} గారు,\n${params.shopName} వద్ద మీ ఖాతా బాకీ ${amount}${daysText} పెండింగ్‌లో ఉంది.\nవీలైనప్పుడు చెల్లించగలరని మనవి.${upiLineTe}\nధన్యవాదాలు! 🙏`;
  }

  if (params.language === 'hi') {
    const daysText = params.overdueDays > 0 ? ` (${params.overdueDays} दिनों से)` : '';
    return `नमस्ते ${params.customerName} जी,\n${params.shopName} पर आपका ${amount}${daysText} का बकाया बाकी है।\nकृपया अपनी सुविधा अनुसार भुगतान कर दें।${upiLineHi}\nधन्यवाद! 🙏`;
  }

  const daysText = params.overdueDays > 0 ? ` (pending for ${params.overdueDays} days)` : '';
  return `Namaste ${params.customerName},\nA gentle reminder from ${params.shopName}: your account balance of ${amount}${daysText} is due.\nKindly clear it at your convenience.${upiLineEn}\nThank you!`;
}

export function buildWhatsAppLink(phone: string, message: string): string {
  const result = buildValidatedWhatsAppReminderLink(phone, message);
  return result.ok ? result.url : '';
}
