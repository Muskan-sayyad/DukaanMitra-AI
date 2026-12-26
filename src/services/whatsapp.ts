import type { LangCode } from '../types/domain';
import { formatINR } from '../store/calculations';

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
  const digits = phone.replace(/\D/g, '');
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  const encoded = encodeURIComponent(message);
  return normalized ? `https://wa.me/${normalized}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
