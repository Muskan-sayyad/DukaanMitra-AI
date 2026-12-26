import { describe, expect, it } from 'vitest';
import {
  buildFallbackReminderTemplate,
  buildValidatedWhatsAppReminderLink,
  buildWhatsAppLink,
  MISSING_REMINDER_PHONE_MESSAGE,
} from './whatsapp';

describe('whatsapp reminder validation', () => {
  it('blocks missing phone numbers and never generates a recipientless wa.me link', () => {
    for (const missing of ['', '   ', null, undefined]) {
      const res = buildValidatedWhatsAppReminderLink(missing, 'Reminder message');
      expect(res).toEqual({
        ok: false,
        error: MISSING_REMINDER_PHONE_MESSAGE,
      });
    }
    expect(buildWhatsAppLink('', 'Reminder message')).toBe('');
  });

  it('blocks invalid Indian mobile numbers (too short or bad prefix)', () => {
    for (const invalid of ['98480', '1234567890', '5987654321', '0000000000', 'abc']) {
      const res = buildValidatedWhatsAppReminderLink(invalid, 'Reminder message');
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toBe(MISSING_REMINDER_PHONE_MESSAGE);
      }
      expect(buildWhatsAppLink(invalid, 'Reminder message')).toBe('');
    }
  });

  it('normalizes valid Indian mobile numbers and URL-encodes multilingual reminder text', () => {
    const message = buildFallbackReminderTemplate({
      shopName: 'Sri Lakshmi Kirana',
      upiId: 'lakshmikirana@upi',
      customerName: 'Raju',
      balance: 500,
      overdueDays: 4,
      language: 'te',
    });

    for (const validPhone of ['9848012345', '+91 98480-12345', '09848012345', '919848012345']) {
      const res = buildValidatedWhatsAppReminderLink(validPhone, message);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.normalizedPhone).toBe('9848012345');
        expect(res.url.startsWith('https://wa.me/919848012345?text=')).toBe(true);
        expect(res.url).toContain(encodeURIComponent('₹500'));
      }
      expect(buildWhatsAppLink(validPhone, message).startsWith('https://wa.me/919848012345?text=')).toBe(true);
    }
  });
});
