import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  appendUniqueAlert,
  buildPaymentAlert,
  calculatePaymentOutcome,
  markAnnouncementIfNew,
  resolvePaymentAnnouncementLanguage,
} from './paymentAlerts';
import { speak } from './ttsService';

class MockUtterance {
  text: string;
  lang = '';
  voice: SpeechSynthesisVoice | null = null;
  rate = 1;
  pitch = 1;
  volume = 1;

  constructor(text: string) {
    this.text = text;
  }
}

describe('paymentAlerts', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      // @ts-expect-error restore missing window
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
    vi.restoreAllMocks();
  });

  it('calculates partial payments accurately and formats required message', () => {
    const outcome = calculatePaymentOutcome({ previousBalance: 500, paymentAmount: 200 });
    expect(outcome).toEqual({
      valid: true,
      previousBalance: 500,
      paymentAmount: 200,
      remainingBalance: 300,
      overpaymentAmount: 0,
      kind: 'partial',
    });

    const alert = buildPaymentAlert({
      id: 'led-1',
      customerId: 'c1',
      customerName: 'Ravi',
      previousBalance: 500,
      paymentAmount: 200,
      paymentMode: 'upi',
      language: 'en',
    });
    expect(alert).not.toBeNull();
    expect(alert!.displayMessage).toBe(
      'Partial Payment Received: Ravi paid ₹200. Remaining balance: ₹300.',
    );
    expect(alert!.speechText).toContain('200 rupees');
    expect(alert!.speechText).toContain('300 rupees');
  });

  it('calculates full payment clearance accurately and formats required message', () => {
    const outcome = calculatePaymentOutcome({ previousBalance: 500, paymentAmount: 500 });
    expect(outcome).toEqual({
      valid: true,
      previousBalance: 500,
      paymentAmount: 500,
      remainingBalance: 0,
      overpaymentAmount: 0,
      kind: 'full',
    });

    const alert = buildPaymentAlert({
      id: 'led-2',
      customerId: 'c1',
      customerName: 'Ravi',
      previousBalance: 500,
      paymentAmount: 500,
      paymentMode: 'cash',
      language: 'en',
    });
    expect(alert!.displayMessage).toBe(
      'Payment Cleared! Ravi has cleared the entire pending balance of ₹500.',
    );
    expect(alert!.kind).toBe('full');
  });

  it('handles payments larger than outstanding balance safely', () => {
    const outcome = calculatePaymentOutcome({ previousBalance: 500, paymentAmount: 650 });
    expect(outcome).toEqual({
      valid: true,
      previousBalance: 500,
      paymentAmount: 650,
      remainingBalance: 0,
      overpaymentAmount: 150,
      kind: 'overpayment',
    });

    const alert = buildPaymentAlert({
      id: 'led-3',
      customerId: 'c1',
      customerName: 'Ravi',
      previousBalance: 500,
      paymentAmount: 650,
      language: 'en',
    });
    expect(alert!.remainingBalance).toBe(0);
    expect(alert!.overpaymentAmount).toBe(150);
    expect(alert!.displayMessage).toContain('₹150 extra');
    expect(alert!.displayMessage).toContain('Remaining balance: ₹0');
  });

  it('rejects zero, negative, NaN, and Infinity payment amounts', () => {
    for (const invalid of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        calculatePaymentOutcome({ previousBalance: 500, paymentAmount: invalid }).valid,
      ).toBe(false);
      expect(
        buildPaymentAlert({
          id: `bad-${invalid}`,
          customerId: 'c1',
          customerName: 'Ravi',
          previousBalance: 500,
          paymentAmount: invalid,
          language: 'en',
        }),
      ).toBeNull();
    }
  });

  it('produces Hindi (Devanagari) and Telugu (Telugu script) notification content', () => {
    const hiPartial = buildPaymentAlert({
      id: 'led-hi',
      customerId: 'c2',
      customerName: 'रमेश',
      previousBalance: 500,
      paymentAmount: 200,
      language: 'hi',
    })!;
    expect(hiPartial.displayMessage).toContain('आंशिक भुगतान प्राप्त');
    expect(hiPartial.displayMessage).toContain('₹200');
    expect(hiPartial.displayMessage).toContain('₹300');

    const teFull = buildPaymentAlert({
      id: 'led-te',
      customerId: 'c3',
      customerName: 'రాజు',
      previousBalance: 500,
      paymentAmount: 500,
      language: 'te',
    })!;
    expect(teFull.displayMessage).toContain('మొత్తం బాకీ చెల్లించారు!');
    expect(teFull.displayMessage).toContain('₹500');
  });

  it('does not speak when TTS is disabled while still producing visible notification', () => {
    const speakSpy = vi.fn();
    globalThis.window = {
      speechSynthesis: {
        getVoices: vi.fn(() => []),
        speak: speakSpy,
        cancel: vi.fn(),
      },
      SpeechSynthesisUtterance: MockUtterance,
    } as unknown as Window & typeof globalThis;

    const alert = buildPaymentAlert({
      id: 'led-muted',
      customerId: 'c1',
      customerName: 'Ravi',
      previousBalance: 500,
      paymentAmount: 200,
      language: 'en',
    })!;
    expect(alert.displayMessage).toContain('Ravi paid ₹200');

    const res = speak(alert.speechText, { lang: alert.language, enabled: false });
    expect(res).toMatchObject({ spoken: false, reason: 'muted' });
    expect(speakSpy).not.toHaveBeenCalled();
  });

  it('prevents duplicate payment notifications and duplicate voice announcements', () => {
    const alert = buildPaymentAlert({
      id: 'led-unique-1',
      customerId: 'c1',
      customerName: 'Ravi',
      previousBalance: 500,
      paymentAmount: 200,
      language: 'en',
    })!;

    const firstList = appendUniqueAlert([], alert);
    const secondList = appendUniqueAlert(firstList, alert);
    expect(firstList).toHaveLength(1);
    expect(secondList).toHaveLength(1);

    const announcedIds = new Set<string>();
    expect(markAnnouncementIfNew(announcedIds, 'led-unique-1')).toBe(true);
    expect(markAnnouncementIfNew(announcedIds, 'led-unique-1')).toBe(false);
    expect(markAnnouncementIfNew(announcedIds, 'led-unique-2')).toBe(true);
  });

  it('resolves announcement language from Settings default, customer preference, or explicit choice', () => {
    expect(
      resolvePaymentAnnouncementLanguage({
        shopLanguage: 'hi',
        customerLanguage: 'te',
      }),
    ).toBe('hi');

    expect(
      resolvePaymentAnnouncementLanguage({
        shopLanguage: 'en',
        customerLanguage: 'te',
        useCustomerLanguage: true,
      }),
    ).toBe('te');

    expect(
      resolvePaymentAnnouncementLanguage({
        shopLanguage: 'en',
        customerLanguage: 'te',
        useCustomerLanguage: true,
        explicitLanguage: 'hi',
      }),
    ).toBe('hi');
  });

  it('translates complete partial, full, and overpayment announcements in English, Hindi, and Telugu', () => {
    for (const kind of ['partial', 'full', 'overpayment'] as const) {
      const paymentAmount = kind === 'partial' ? 200 : kind === 'full' ? 500 : 650;

      const en = buildPaymentAlert({
        id: `en-${kind}`,
        customerId: 'c1',
        customerName: 'Ravi',
        previousBalance: 500,
        paymentAmount,
        language: 'en',
      })!;
      const hi = buildPaymentAlert({
        id: `hi-${kind}`,
        customerId: 'c1',
        customerName: 'Ravi',
        previousBalance: 500,
        paymentAmount,
        language: 'hi',
      })!;
      const te = buildPaymentAlert({
        id: `te-${kind}`,
        customerId: 'c1',
        customerName: 'Ravi',
        previousBalance: 500,
        paymentAmount,
        language: 'te',
      })!;

      expect(en.language).toBe('en');
      expect(hi.language).toBe('hi');
      expect(te.language).toBe('te');
      // Verify complete sentence translation (not English with just a name replaced)
      expect(hi.speechText).toMatch(/[\u0900-\u097F]/);
      expect(hi.speechText).toContain('रुपये');
      expect(te.speechText).toMatch(/[\u0C00-\u0C7F]/);
      expect(te.speechText).toContain('రూపాయలు');
    }
  });
});
