import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearLastAnnouncement,
  detectSpeechLanguage,
  getLastAnnouncement,
  getVoiceAvailability,
  isTtsSupported,
  prepareSpeechText,
  replayLast,
  selectBestVoice,
  speak,
  speakAsync,
  stop,
  toVoiceLocale,
  waitForVoices,
} from './ttsService';

class MockUtterance {
  text: string;
  lang = '';
  voice: SpeechSynthesisVoice | null = null;
  rate = 1;
  pitch = 1;
  volume = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

function makeVoice(name: string, lang: string, localService = false): SpeechSynthesisVoice {
  return {
    name,
    lang,
    localService,
    default: false,
    voiceURI: name,
  } as SpeechSynthesisVoice;
}

describe('ttsService', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    clearLastAnnouncement();
    if (originalWindow === undefined) {
      // @ts-expect-error restoring undefined window in node test env
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
    vi.restoreAllMocks();
  });

  function installMockSpeech(voices: SpeechSynthesisVoice[]) {
    const speakSpy = vi.fn();
    const cancelSpy = vi.fn();
    const mockWindow = {
      speechSynthesis: {
        getVoices: vi.fn(() => voices),
        speak: speakSpy,
        cancel: cancelSpy,
      },
      SpeechSynthesisUtterance: MockUtterance,
    } as unknown as Window & typeof globalThis;

    globalThis.window = mockWindow;
    return { speakSpy, cancelSpy };
  }

  it('handles missing speechSynthesis gracefully without crashing', () => {
    // @ts-expect-error simulate environment without window/speechSynthesis
    delete globalThis.window;

    expect(isTtsSupported()).toBe(false);
    expect(() => stop()).not.toThrow();

    const avail = getVoiceAvailability('te');
    expect(avail.supported).toBe(false);
    expect(avail.locale).toBe('te-IN');
    expect(avail.voice).toBeNull();

    const result = speak('Hello', { lang: 'te' });
    expect(result).toMatchObject({
      spoken: false,
      reason: 'unsupported',
      locale: 'te-IN',
      voiceName: null,
    });
    expect(result.message).toBeTruthy();
  });

  it('suppresses speech when muted or when message is an error', () => {
    const { speakSpy, cancelSpy } = installMockSpeech([makeVoice('English India', 'en-IN', true)]);

    expect(speak('Saved!', { lang: 'en', enabled: false })).toMatchObject({
      spoken: false,
      reason: 'muted',
      locale: 'en-IN',
    });

    expect(speak('Network failed', { lang: 'en', enabled: true, isError: true })).toMatchObject({
      spoken: false,
      reason: 'error_suppressed',
      locale: 'en-IN',
    });

    expect(speakSpy).not.toHaveBeenCalled();
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(getLastAnnouncement()).toBeNull();
  });

  it('selects best available voice for Telugu (te-IN), Hindi (hi-IN), and English (en-IN)', () => {
    const voices = [
      makeVoice('US English', 'en-US', true),
      makeVoice('Google English India', 'en-IN', false),
      makeVoice('Local English India', 'en-IN', true),
      makeVoice('Hindi Voice', 'hi-IN', false),
      makeVoice('Telugu Fallback', 'te', false),
      makeVoice('Telugu India', 'te-IN', true),
    ];

    expect(toVoiceLocale('te')).toBe('te-IN');
    expect(toVoiceLocale('hi')).toBe('hi-IN');
    expect(toVoiceLocale('en')).toBe('en-IN');

    expect(selectBestVoice(voices, 'te')?.name).toBe('Telugu India');
    expect(selectBestVoice(voices, 'hi')?.name).toBe('Hindi Voice');
    expect(selectBestVoice(voices, 'en')?.name).toBe('Local English India');

    // Falls back to base language when exact region is missing
    const noExactTe = [makeVoice('Telugu Generic', 'te', false)];
    expect(selectBestVoice(noExactTe, 'te-IN')?.name).toBe('Telugu Generic');

    // Falls back to null gracefully when no matching language voice is installed
    expect(selectBestVoice([makeVoice('French', 'fr-FR', true)], 'te')).toBeNull();
  });

  it('cancels previous speech before speaking and supports replayLast', () => {
    const { speakSpy, cancelSpy } = installMockSpeech([
      makeVoice('Telugu India', 'te-IN', true),
      makeVoice('Hindi India', 'hi-IN', true),
    ]);

    const first = speak('షాప్ సెట్టింగ్స్ సేవ్ అయ్యాయి.', { lang: 'te' });
    expect(first).toEqual({
      spoken: true,
      source: 'browser',
      locale: 'te-IN',
      voiceName: 'Telugu India',
    });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(speakSpy).toHaveBeenCalledTimes(1);
    const firstUtterance = speakSpy.mock.calls[0][0] as MockUtterance;
    expect(firstUtterance.lang).toBe('te-IN');
    expect(firstUtterance.voice?.name).toBe('Telugu India');

    const second = speak('दुकान की सेटिंग्स सेव हो गई हैं।', { lang: 'hi' });
    expect(second.spoken).toBe(true);
    expect(second.locale).toBe('hi-IN');
    expect(cancelSpy).toHaveBeenCalledTimes(2);
    expect(speakSpy).toHaveBeenCalledTimes(2);

    const replayed = replayLast({ enabled: true });
    expect(replayed.spoken).toBe(true);
    expect(replayed.locale).toBe('hi-IN');
    expect(cancelSpy).toHaveBeenCalledTimes(3);
    expect(speakSpy).toHaveBeenCalledTimes(3);

    expect(replayLast({ enabled: false })).toMatchObject({
      spoken: false,
      reason: 'muted',
    });
  });

  it('detects speech language from script and cleans markdown before reading AI responses', () => {
    expect(detectSpeechLanguage('రాజు బాకీ ₹1,250 ఉంది.', 'en')).toBe('te');
    expect(detectSpeechLanguage('रमेश का उधार ₹850 है।', 'en')).toBe('hi');
    expect(detectSpeechLanguage('Total profit is ₹900.', 'en')).toBe('en');
    expect(prepareSpeechText('**Total**: `₹900`')).toBe('Total: ₹900');
  });

  it('waits for voiceschanged, reports missing Telugu voice when fallback disabled, and skips cancel when idle', async () => {
    let voices: SpeechSynthesisVoice[] = [];
    const listeners = new Set<() => void>();
    const speakSpy = vi.fn();
    const cancelSpy = vi.fn();

    globalThis.window = {
      speechSynthesis: {
        speaking: false,
        pending: false,
        getVoices: vi.fn(() => voices),
        speak: speakSpy,
        cancel: cancelSpy,
        addEventListener: vi.fn((event: string, cb: () => void) => {
          if (event === 'voiceschanged') listeners.add(cb);
        }),
        removeEventListener: vi.fn((event: string, cb: () => void) => {
          if (event === 'voiceschanged') listeners.delete(cb);
        }),
      },
      SpeechSynthesisUtterance: MockUtterance,
    } as unknown as Window & typeof globalThis;

    // Simulate async browser voice load firing with ONLY English voice installed
    const waitPromise = waitForVoices(500);
    setTimeout(() => {
      voices = [makeVoice('English India', 'en-IN', true)];
      listeners.forEach((cb) => cb());
    }, 10);

    const loaded = await waitPromise;
    expect(loaded).toHaveLength(1);

    // Asking for Telugu with fallback disabled reports missing te-IN voice honestly
    const missingTe = await speakAsync('రాజు బాకీ ₹500 ఉంది.', {
      lang: 'te',
      requireMatchingVoice: true,
      allowBackendFallback: false,
    });
    expect(missingTe.spoken).toBe(false);
    expect(missingTe.reason).toBe('no_voice');
    expect(missingTe.message).toContain('Telugu (te-IN)');
    expect(speakSpy).not.toHaveBeenCalled();

    // Now install Hindi voice and verify speakAsync does NOT call cancel() while idle
    voices = [
      makeVoice('English India', 'en-IN', true),
      makeVoice('Hindi India', 'hi-IN', true),
    ];
    const hiResult = await speakAsync('रमेश ने ₹200 दिए।', {
      lang: 'hi',
      requireMatchingVoice: true,
    });
    expect(hiResult).toEqual({
      spoken: true,
      source: 'browser',
      locale: 'hi-IN',
      voiceName: 'Hindi India',
    });
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(speakSpy).toHaveBeenCalledTimes(1);
    const spokenUtterance = speakSpy.mock.calls[0][0] as MockUtterance;
    expect(spokenUtterance.text).toBe('रमेश ने ₹200 दिए।');
    expect(spokenUtterance.lang).toBe('hi-IN');
    expect(spokenUtterance.voice?.name).toBe('Hindi India');
  });

  it('prefers browser Telugu voice first without calling Sarvam backend', async () => {
    const fetchSpy = vi.fn();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const { speakSpy } = installMockSpeech([makeVoice('Google Telugu', 'te-IN', true)]);
    try {
      const res = await speakAsync('నమస్కారం రాజు గారు', { lang: 'te' });
      expect(res).toEqual({
        spoken: true,
        source: 'browser',
        locale: 'te-IN',
        voiceName: 'Google Telugu',
      });
      expect(speakSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('falls back to Sarvam /api/tts/telugu when no browser Telugu voice exists and cleans up audio on stop', async () => {
    const originalFetch = globalThis.fetch;
    const originalAudio = globalThis.Audio;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const originalNavigator = globalThis.navigator;

    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      configurable: true,
    });

    const playSpy = vi.fn(() => Promise.resolve());
    const pauseSpy = vi.fn();
    const revokeSpy = vi.fn();
    const createSpy = vi.fn(() => 'blob:mock-telugu-audio');

    class MockAudio {
      src: string;
      volume = 1;
      playbackRate = 1;
      paused = false;
      ended = false;
      onplay: (() => void) | null = null;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(src: string) {
        this.src = src;
      }
      play = playSpy;
      pause = pauseSpy;
    }

    globalThis.Audio = MockAudio as unknown as typeof Audio;
    URL.createObjectURL = createSpy;
    URL.revokeObjectURL = revokeSpy;

    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' }),
    }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    installMockSpeech([makeVoice('English India', 'en-IN', true)]);

    try {
      const res = await speakAsync('రాజు 200 రూపాయలు చెల్లించారు.', { lang: 'te' });
      expect(res).toEqual({
        spoken: true,
        source: 'sarvam',
        locale: 'te-IN',
        voiceName: 'Sarvam AI Bulbul (te-IN)',
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/tts/telugu');
      expect(playSpy).toHaveBeenCalledTimes(1);

      stop();
      expect(pauseSpy).toHaveBeenCalledTimes(1);
      expect(revokeSpy).toHaveBeenCalledWith('blob:mock-telugu-audio');
    } finally {
      globalThis.fetch = originalFetch;
      globalThis.Audio = originalAudio;
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      Object.defineProperty(globalThis, 'navigator', {
        value: originalNavigator,
        configurable: true,
      });
    }
  });

  it('skips Sarvam fetch gracefully when offline and handles missing server key (503)', async () => {
    const originalFetch = globalThis.fetch;
    const originalNavigator = globalThis.navigator;
    const originalAudio = globalThis.Audio;
    const originalCreateObjectURL = URL.createObjectURL;
    globalThis.Audio = vi.fn() as unknown as typeof Audio;
    URL.createObjectURL = vi.fn(() => 'blob:mock-audio');
    installMockSpeech([makeVoice('English India', 'en-IN', true)]);

    try {
      // Offline case
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: false },
        configurable: true,
      });
      const offlineFetchSpy = vi.fn();
      globalThis.fetch = offlineFetchSpy as unknown as typeof fetch;

      const offlineRes = await speakAsync('నమస్కారం', { lang: 'te' });
      expect(offlineRes.spoken).toBe(false);
      expect(offlineRes.reason).toBe('offline');
      expect(offlineFetchSpy).not.toHaveBeenCalled();

      // Online but SARVAM_API_KEY not configured (HTTP 503)
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true },
        configurable: true,
      });
      globalThis.fetch = vi.fn(async () => ({
        ok: false,
        status: 503,
        json: async () => ({
          detail: { code: 'TTS_NOT_CONFIGURED', message: 'Add SARVAM_API_KEY in server/.env.' },
        }),
      })) as unknown as typeof fetch;

      const unconfiguredRes = await speakAsync('నమస్కారం', { lang: 'te' });
      expect(unconfiguredRes.spoken).toBe(false);
      expect(unconfiguredRes.reason).toBe('no_voice');
      expect(unconfiguredRes.message).toContain('SARVAM_API_KEY');
    } finally {
      globalThis.fetch = originalFetch;
      globalThis.Audio = originalAudio;
      URL.createObjectURL = originalCreateObjectURL;
      Object.defineProperty(globalThis, 'navigator', {
        value: originalNavigator,
        configurable: true,
      });
    }
  });
});
