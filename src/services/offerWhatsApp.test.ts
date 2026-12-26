import { describe, expect, it, vi } from 'vitest';
import { createSeedState } from '../data/seedData';
import { shopReducer } from '../store/ShopContext';
import type { OfferSendLog, SmartOffer } from '../types/domain';
import {
  buildOfferWhatsAppUrl,
  buildPersonalizedOfferMessage,
  canTriggerWhatsAppSend,
  isAllowedOfferSendStatus,
  openWhatsAppUrl,
  validateWhatsAppPhone,
} from './offerWhatsApp';

const SAMPLE_OFFER: SmartOffer = {
  id: 'offer-1',
  title: 'Family Rice & Dal Combo',
  type: 'loyalty',
  items: [
    { productId: 'p1', productName: 'Sona Masoori Rice', quantity: 2, unit: 'kg', sellingPrice: 64, costPrice: 52 },
    { productId: 'p2', productName: 'Toor Dal', quantity: 1, unit: 'kg', sellingPrice: 162, costPrice: 132 },
  ],
  originalTotal: 290,
  offerPrice: 270,
  discountAmount: 20,
  discountPct: 6.9,
  unitCostTotal: 236,
  estimatedProfit: 34,
  profitMarginPct: 12.6,
  reasoning: 'Reward loyal repeat buyers',
  targetAudience: 'Loyal customers',
  promoMessage: 'Save ₹20 today!',
  validUntil: '2026-12-31',
  maxBundlesInStock: 8,
};

describe('offerWhatsApp', () => {
  it('validates and normalizes Indian mobile numbers locally', () => {
    expect(validateWhatsAppPhone('9848012345')).toMatchObject({
      valid: true,
      normalized: '9848012345',
      display: '+91 9848012345',
    });
    expect(validateWhatsAppPhone('+91 98480-12345')).toMatchObject({
      valid: true,
      normalized: '9848012345',
    });
    expect(validateWhatsAppPhone('09848012345')).toMatchObject({
      valid: true,
      normalized: '9848012345',
    });
    // Missing, short, or invalid prefix rejected
    expect(validateWhatsAppPhone('')).toMatchObject({ valid: false });
    expect(validateWhatsAppPhone('98480')).toMatchObject({ valid: false });
    expect(validateWhatsAppPhone('1234567890')).toMatchObject({ valid: false });
  });

  it('builds correctly URL-encoded official wa.me links and rejects invalid phone/empty message', () => {
    const res = buildOfferWhatsAppUrl({
      phone: '+91 98480 12345',
      message: 'నమస్కారం రాజు గారు!\nఆఫర్ ధర: ₹270',
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.url.startsWith('https://wa.me/919848012345?text=')).toBe(true);
      expect(res.url).toContain(encodeURIComponent('₹270'));
      expect(res.url).toContain('%0A');
    }

    expect(buildOfferWhatsAppUrl({ phone: '', message: 'Valid message' }).ok).toBe(false);
    expect(buildOfferWhatsAppUrl({ phone: '9848012345', message: '   ' }).ok).toBe(false);
  });

  it('uses customer preferred language and never invents discounts or expiry dates', () => {
    const teMsg = buildPersonalizedOfferMessage({
      shopName: 'Sri Lakshmi Kirana',
      customer: { name: 'Raju', preferredLanguage: 'te' },
      offer: SAMPLE_OFFER,
    });
    expect(teMsg).toContain('నమస్కారం Raju గారు');
    expect(teMsg).toContain('₹270');
    expect(teMsg).toContain('2026-12-31');

    const hiMsg = buildPersonalizedOfferMessage({
      shopName: 'Sri Lakshmi Kirana',
      customer: { name: 'Ramesh', preferredLanguage: 'hi' },
      offer: SAMPLE_OFFER,
    });
    expect(hiMsg).toContain('नमस्ते Ramesh जी');
    expect(hiMsg).toContain('₹270');
    expect(hiMsg).toContain('2026-12-31');

    // Offer with zero discount and no expiry date must NOT invent either
    const noDiscountOffer: SmartOffer = {
      ...SAMPLE_OFFER,
      offerPrice: 290,
      discountAmount: 0,
      discountPct: 0,
      validUntil: undefined,
      maxBundlesInStock: undefined,
    };
    const enMsg = buildPersonalizedOfferMessage({
      shopName: 'Sri Lakshmi Kirana',
      customer: { name: 'Priya', preferredLanguage: 'en' },
      offer: noDiscountOffer,
    });
    expect(enMsg).not.toContain('Save:');
    expect(enMsg).not.toContain('Valid until');
    expect(enMsg).toContain('₹290');
  });

  it('requires explicit shopkeeper approval before opening WhatsApp', () => {
    expect(
      canTriggerWhatsAppSend({ phone: '9848012345', message: 'Offer', approved: false }),
    ).toMatchObject({ allowed: false });

    expect(
      canTriggerWhatsAppSend({ phone: '9848012345', message: 'Offer', approved: true }),
    ).toMatchObject({ allowed: true });
  });

  it('handles popup blocking gracefully', () => {
    const blocked = openWhatsAppUrl('https://wa.me/919848012345?text=hi', () => null);
    expect(blocked.opened).toBe(false);
    expect(blocked.error).toContain('Popup was blocked');

    const openedSpy = vi.fn(() => ({} as Window));
    const ok = openWhatsAppUrl('https://wa.me/919848012345?text=hi', openedSpy);
    expect(ok.opened).toBe(true);
    expect(openedSpy).toHaveBeenCalledWith(
      'https://wa.me/919848012345?text=hi',
      '_blank',
      'noopener,noreferrer',
    );
  });

  it('persists prepared/whatsapp_opened tracking and blocks false delivered/read statuses', () => {
    expect(isAllowedOfferSendStatus('prepared')).toBe(true);
    expect(isAllowedOfferSendStatus('whatsapp_opened')).toBe(true);
    expect(isAllowedOfferSendStatus('delivered')).toBe(false);
    expect(isAllowedOfferSendStatus('read')).toBe(false);

    const initial = createSeedState();
    const preparedLog: OfferSendLog = {
      id: 'log-1',
      offerId: SAMPLE_OFFER.id,
      offerTitle: SAMPLE_OFFER.title,
      customerId: 'cust-raju',
      customerName: 'Raju Yadav',
      phone: '9848012345',
      language: 'te',
      message: 'Test offer',
      status: 'prepared',
      preparedAt: '2026-12-26T12:00:00Z',
    };

    const withPrepared = shopReducer(initial, {
      type: 'UPSERT_OFFER_SEND_LOG',
      payload: preparedLog,
    });
    expect(withPrepared.offerSendLogs).toHaveLength(1);
    expect(withPrepared.offerSendLogs![0].status).toBe('prepared');

    const withOpened = shopReducer(withPrepared, {
      type: 'UPSERT_OFFER_SEND_LOG',
      payload: { ...preparedLog, status: 'whatsapp_opened', openedAt: '2026-12-26T12:01:00Z' },
    });
    expect(withOpened.offerSendLogs).toHaveLength(1);
    expect(withOpened.offerSendLogs![0].status).toBe('whatsapp_opened');
    expect(withOpened.offerSendLogs![0].openedAt).toBe('2026-12-26T12:01:00Z');

    // Attempt to force an unverified 'delivered' status must be ignored by reducer
    const rejectedDelivered = shopReducer(withOpened, {
      type: 'UPSERT_OFFER_SEND_LOG',
      payload: { ...preparedLog, status: 'delivered' as OfferSendLog['status'] },
    });
    expect(rejectedDelivered.offerSendLogs![0].status).toBe('whatsapp_opened');
  });
});
