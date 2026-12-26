import { buildApiUrl } from '../config/api';
import { buildAuthHeaders } from '../lib/supabase';
import type { LangCode, VoiceLangCode } from '../types/domain';
import { isBrowserOnline } from '../utils/connectivity';

export type TtsLangInput = LangCode | VoiceLangCode;

export interface TtsSpeakOptions {
  lang?: TtsLangInput;
  /** When false, speech is suppressed cleanly (muted). Defaults to true. */
  enabled?: boolean;
  /** Prevents error messages from ever being announced as successful actions. */
  isError?: boolean;
  /**
   * When true, refuse to speak with a mismatched browser voice and return
   * reason: 'no_voice' (or use Sarvam backend fallback for Telugu if enabled).
   */
  requireMatchingVoice?: boolean;
  /**
   * Allows Telugu (te-IN) to fall back to the local FastAPI Sarvam AI Bulbul
   * proxy when the browser has no matching Telugu voice. Defaults to true.
   * English and Hindi always stay strictly on browser SpeechSynthesis.
   */
  allowBackendFallback?: boolean;
  rate?: number;
  pitch?: number;
  volume?: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (reason?: string) => void;
}

export interface TtsAnnouncement {
  text: string;
  locale: VoiceLangCode;
  timestamp: string;
}

export interface TtsSpeakResult {
  spoken: boolean;
  source?: 'browser' | 'sarvam';
  reason?:
    | 'muted'
    | 'unsupported'
    | 'empty'
    | 'error_suppressed'
    | 'no_voice'
    | 'offline'
    | 'failed';
  locale: VoiceLangCode;
  voiceName: string | null;
  message?: string;
}

export interface VoiceAvailability {
  supported: boolean;
  locale: VoiceLangCode;
  voice: SpeechSynthesisVoice | null;
  hasExactLocale: boolean;
  hasLanguageMatch: boolean;
}

export interface TeluguTtsBackendStatus {
  provider: string;
  language: string;
  model: string;
  speaker: string;
  codec: string;
  configured: boolean;
}

const LANG_TO_LOCALE: Record<LangCode, VoiceLangCode> = {
  en: 'en-IN',
  hi: 'hi-IN',
  te: 'te-IN',
};

const LOCALE_LABELS: Record<VoiceLangCode, string> = {
  'te-IN': 'Telugu (te-IN)',
  'hi-IN': 'Hindi (hi-IN)',
  'en-IN': 'English (en-IN)',
};

const LANGUAGE_NAME_HINTS: Record<'en' | 'hi' | 'te', string[]> = {
  te: ['telugu', 'తెలుగు'],
  hi: ['hindi', 'हिन्दी', 'हिंदी'],
  en: ['english'],
};

const TELUGU_SCRIPT_RE = /[\u0C00-\u0C7F]/g;
const DEVANAGARI_SCRIPT_RE = /[\u0900-\u097F]/g;

let lastAnnouncement: TtsAnnouncement | null = null;
let activePlaybackToken = 0;
let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;

function stopFallbackAudio(): void {
  if (activeAudio) {
    try {
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.onplay = null;
      activeAudio.pause();
      activeAudio.src = '';
    } catch {
      // Ignore HTMLAudioElement teardown errors.
    }
    activeAudio = null;
  }
  if (activeAudioUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(activeAudioUrl);
    } catch {
      // Ignore revoke errors.
    }
  }
  activeAudioUrl = null;
}

export function toVoiceLocale(lang: TtsLangInput = 'en'): VoiceLangCode {
  if (lang === 'te-IN' || lang === 'hi-IN' || lang === 'en-IN') {
    return lang;
  }
  return LANG_TO_LOCALE[lang] ?? 'en-IN';
}

/**
 * Detects spoken language from actual text script so Telugu and Hindi responses
 * are always read with the matching SpeechSynthesis locale.
 */
export function detectSpeechLanguage(text: string, fallback: LangCode = 'en'): LangCode {
  const teCount = (text.match(TELUGU_SCRIPT_RE) ?? []).length;
  const hiCount = (text.match(DEVANAGARI_SCRIPT_RE) ?? []).length;
  if (teCount > 0 || hiCount > 0) {
    return teCount >= hiCount ? 'te' : 'hi';
  }
  return fallback;
}

/** Lightly strips markdown formatting so TTS reads AI answers cleanly. */
export function prepareSpeechText(text: string): string {
  return text
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isTtsSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.speechSynthesis !== 'undefined' &&
    window.speechSynthesis !== null &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

export function isAudioPlaybackSupported(): boolean {
  return (
    typeof Audio !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  );
}

export function isSpeaking(): boolean {
  if (activeAudio && !activeAudio.paused && !activeAudio.ended) {
    return true;
  }
  if (!isTtsSupported()) return false;
  try {
    return Boolean(window.speechSynthesis.speaking || window.speechSynthesis.pending);
  } catch {
    return false;
  }
}

export function getAvailableVoices(): SpeechSynthesisVoice[] {
  if (!isTtsSupported()) return [];
  try {
    return window.speechSynthesis.getVoices() ?? [];
  } catch {
    return [];
  }
}

/**
 * Waits for browser SpeechSynthesis voices to finish loading asynchronously
 * (via 'voiceschanged'), returning immediately if already loaded.
 */
export function waitForVoices(timeoutMs = 1500): Promise<SpeechSynthesisVoice[]> {
  if (!isTtsSupported()) return Promise.resolve([]);

  const initial = getAvailableVoices();
  if (initial.length > 0) {
    return Promise.resolve(initial);
  }

  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    let settled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timerId !== undefined) clearTimeout(timerId);
      if (typeof synth.removeEventListener === 'function') {
        synth.removeEventListener('voiceschanged', handleVoicesChanged);
      }
      resolve(getAvailableVoices());
    };

    const handleVoicesChanged = () => {
      if (getAvailableVoices().length > 0) {
        finish();
      }
    };

    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', handleVoicesChanged);
    }

    timerId = setTimeout(finish, timeoutMs);
  });
}

/**
 * Picks the best installed SpeechSynthesisVoice for a target locale:
 * 1. Exact locale match (e.g. te-IN), preferring local voices
 * 2. Same base language match (e.g. te-*, hi-*, en-*)
 * 3. Voice name hint match (e.g. "Google తెలుగు", "Hindi India")
 */
export function selectBestVoice(
  voices: SpeechSynthesisVoice[],
  lang: TtsLangInput,
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const targetLocale = toVoiceLocale(lang).toLowerCase();
  const baseLang = targetLocale.split('-')[0] as 'en' | 'hi' | 'te';

  const exactMatches = voices.filter((v) => (v.lang || '').toLowerCase() === targetLocale);
  if (exactMatches.length > 0) {
    return exactMatches.find((v) => v.localService) ?? exactMatches[0];
  }

  const baseMatches = voices.filter((v) => {
    const vLang = (v.lang || '').toLowerCase();
    return vLang === baseLang || vLang.startsWith(`${baseLang}-`);
  });
  if (baseMatches.length > 0) {
    return baseMatches.find((v) => v.localService) ?? baseMatches[0];
  }

  const hints = LANGUAGE_NAME_HINTS[baseLang] ?? [];
  const nameMatch = voices.find((v) => {
    const name = (v.name || '').toLowerCase();
    return hints.some((hint) => name.includes(hint));
  });
  return nameMatch ?? null;
}

export function getVoiceAvailability(lang: TtsLangInput): VoiceAvailability {
  const locale = toVoiceLocale(lang);
  if (!isTtsSupported()) {
    return {
      supported: false,
      locale,
      voice: null,
      hasExactLocale: false,
      hasLanguageMatch: false,
    };
  }

  const voices = getAvailableVoices();
  const best = selectBestVoice(voices, locale);
  const targetLower = locale.toLowerCase();
  const baseLang = targetLower.split('-')[0];

  const hasExactLocale = Boolean(best && (best.lang || '').toLowerCase() === targetLower);
  const hasLanguageMatch = Boolean(
    best &&
      ((best.lang || '').toLowerCase().startsWith(baseLang) ||
        (LANGUAGE_NAME_HINTS[baseLang as 'en' | 'hi' | 'te'] ?? []).some((h) =>
          (best.name || '').toLowerCase().includes(h),
        )),
  );

  return {
    supported: true,
    locale,
    voice: best,
    hasExactLocale,
    hasLanguageMatch,
  };
}

/** Checks whether the backend Sarvam AI Telugu TTS fallback is configured (never returns keys). */
export async function checkTeluguTtsStatus(): Promise<TeluguTtsBackendStatus | null> {
  if (!isBrowserOnline()) return null;
  try {
    const response = await fetch(buildApiUrl('/api/tts/status'));
    if (!response.ok) return null;
    return (await response.json()) as TeluguTtsBackendStatus;
  } catch {
    return null;
  }
}

/** Stops any currently queued or playing browser speech or Sarvam fallback audio safely. */
export function stop(): void {
  activePlaybackToken += 1;
  stopFallbackAudio();
  if (!isTtsSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore browser speech synthesis cancel errors.
  }
}

export function getLastAnnouncement(): TtsAnnouncement | null {
  return lastAnnouncement;
}

export function clearLastAnnouncement(): void {
  lastAnnouncement = null;
}

async function playTeluguSarvamFallback(
  trimmed: string,
  options: TtsSpeakOptions,
): Promise<TtsSpeakResult> {
  const locale: VoiceLangCode = 'te-IN';

  if (!isBrowserOnline()) {
    return {
      spoken: false,
      reason: 'offline',
      locale,
      voiceName: null,
      message:
        'No Telugu browser voice is installed, and you are offline. Reconnect to use Sarvam AI Telugu voice fallback.',
    };
  }

  if (!isAudioPlaybackSupported()) {
    return {
      spoken: false,
      reason: 'unsupported',
      locale,
      voiceName: null,
      message: 'Audio playback is not supported in this browser.',
    };
  }

  // Stop any existing speech/audio before starting a new request.
  stop();
  const token = activePlaybackToken;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  let response: Response;
  try {
    const headers = await buildAuthHeaders();
    response = await fetch(buildApiUrl('/api/tts/telugu'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: trimmed }),
      signal: controller.signal,
    });
  } catch {
    clearTimeout(timeoutId);
    return {
      spoken: false,
      reason: 'failed',
      locale,
      voiceName: null,
      message:
        'Telugu voice fallback is unreachable. Make sure the FastAPI server is running.',
    };
  } finally {
    clearTimeout(timeoutId);
  }

  // Another stop() or speak() superseded this request while fetching.
  if (token !== activePlaybackToken) {
    return { spoken: false, reason: 'failed', locale, voiceName: null };
  }

  if (!response.ok) {
    let message = `Telugu voice fallback failed (HTTP ${response.status}).`;
    let reason: TtsSpeakResult['reason'] = 'failed';
    try {
      const err = await response.json();
      if (err?.detail?.code === 'TTS_NOT_CONFIGURED') {
        reason = 'no_voice';
      }
      if (err?.detail?.message) {
        message = err.detail.message;
      }
    } catch {
      // Keep default error message.
    }
    return { spoken: false, reason, locale, voiceName: null, message };
  }

  let audioBlob: Blob;
  try {
    audioBlob = await response.blob();
  } catch {
    return {
      spoken: false,
      reason: 'failed',
      locale,
      voiceName: null,
      message: 'Could not read audio stream from Sarvam Telugu TTS.',
    };
  }

  if (token !== activePlaybackToken) {
    return { spoken: false, reason: 'failed', locale, voiceName: null };
  }

  if (!audioBlob || audioBlob.size === 0) {
    return {
      spoken: false,
      reason: 'failed',
      locale,
      voiceName: null,
      message: 'Received empty audio from Telugu TTS service.',
    };
  }

  const objectUrl = URL.createObjectURL(audioBlob);
  activeAudioUrl = objectUrl;
  const audio = new Audio(objectUrl);
  audio.volume = options.volume ?? 1.0;
  audio.playbackRate = options.rate ?? 1.0;
  activeAudio = audio;

  audio.onplay = () => {
    if (token === activePlaybackToken) {
      options.onStart?.();
    }
  };
  audio.onended = () => {
    if (token === activePlaybackToken) {
      stopFallbackAudio();
      options.onEnd?.();
    }
  };
  audio.onerror = () => {
    if (token === activePlaybackToken) {
      stopFallbackAudio();
      options.onError?.('failed');
    }
  };

  lastAnnouncement = {
    text: trimmed,
    locale,
    timestamp: new Date().toISOString(),
  };

  try {
    await audio.play();
    return {
      spoken: true,
      source: 'sarvam',
      locale,
      voiceName: 'Sarvam AI Bulbul (te-IN)',
    };
  } catch {
    if (token === activePlaybackToken) {
      stopFallbackAudio();
    }
    return {
      spoken: false,
      reason: 'failed',
      locale,
      voiceName: null,
      message:
        'Browser blocked audio autoplay. Tap Read Aloud or Replay to hear the Telugu voice.',
    };
  }
}

function runSpeakWithVoices(
  trimmed: string,
  locale: VoiceLangCode,
  voices: SpeechSynthesisVoice[],
  options: TtsSpeakOptions,
  forceCancel: boolean,
): TtsSpeakResult {
  const bestVoice = selectBestVoice(voices, locale);
  const requireMatch = options.requireMatchingVoice ?? false;

  if (requireMatch && locale !== 'en-IN' && !bestVoice) {
    const label = LOCALE_LABELS[locale];
    return {
      spoken: false,
      reason: 'no_voice',
      locale,
      voiceName: null,
      message: `No ${label} voice is installed in this browser. Install a ${label} speech voice in your browser/OS settings to hear this language.`,
    };
  }

  // Stop any fallback audio playing and cancel SpeechSynthesis only when active/forced.
  stopFallbackAudio();
  if (forceCancel || isSpeaking()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore cancel errors.
    }
  }

  const token = ++activePlaybackToken;

  try {
    const utterance = new window.SpeechSynthesisUtterance(trimmed);
    // Preserve requested locale explicitly so SpeechSynthesis uses the right language engine.
    utterance.lang = bestVoice?.lang || locale;
    if (bestVoice) {
      utterance.voice = bestVoice;
    }
    utterance.rate = options.rate ?? 0.96;
    utterance.pitch = options.pitch ?? 1.0;
    utterance.volume = options.volume ?? 1.0;

    if (options.onStart) {
      utterance.onstart = () => {
        if (token === activePlaybackToken) {
          options.onStart?.();
        }
      };
    }

    utterance.onend = () => {
      if (token === activePlaybackToken) {
        options.onEnd?.();
      }
    };

    utterance.onerror = () => {
      if (token === activePlaybackToken) {
        options.onError?.('failed');
      }
    };

    lastAnnouncement = {
      text: trimmed,
      locale,
      timestamp: new Date().toISOString(),
    };

    window.speechSynthesis.speak(utterance);
    return {
      spoken: true,
      source: 'browser',
      locale,
      voiceName: bestVoice?.name ?? null,
    };
  } catch {
    return {
      spoken: false,
      reason: 'failed',
      locale,
      voiceName: null,
      message: 'Could not start speech playback in this browser.',
    };
  }
}

/**
 * Synchronous browser SpeechSynthesis helper (kept for backwards compatibility).
 * Cancels previous speech/audio before speaking a new announcement.
 */
export function speak(text: string, options: TtsSpeakOptions = {}): TtsSpeakResult {
  const locale = toVoiceLocale(options.lang ?? 'en');
  const trimmed = prepareSpeechText(text);

  if (options.isError) {
    return { spoken: false, reason: 'error_suppressed', locale, voiceName: null };
  }
  if (options.enabled === false) {
    return { spoken: false, reason: 'muted', locale, voiceName: null };
  }
  if (!trimmed) {
    return { spoken: false, reason: 'empty', locale, voiceName: null };
  }
  if (!isTtsSupported()) {
    return {
      spoken: false,
      reason: 'unsupported',
      locale,
      voiceName: null,
      message: 'Text-to-speech is not supported in this browser.',
    };
  }

  return runSpeakWithVoices(trimmed, locale, getAvailableVoices(), options, true);
}

/**
 * Async hybrid speech helper:
 * 1. Always tries browser SpeechSynthesis FIRST (English & Hindi stay strictly browser-based).
 * 2. For Telugu (te-IN), if no matching browser voice is installed and allowBackendFallback
 *    is true (default), seamlessly falls back to Sarvam AI Bulbul via /api/tts/telugu.
 * 3. Handles missing voices, offline state, and network errors gracefully.
 */
export async function speakAsync(
  text: string,
  options: TtsSpeakOptions = {},
): Promise<TtsSpeakResult> {
  const locale = toVoiceLocale(options.lang ?? 'en');
  const trimmed = prepareSpeechText(text);

  if (options.isError) {
    return { spoken: false, reason: 'error_suppressed', locale, voiceName: null };
  }
  if (options.enabled === false) {
    return {
      spoken: false,
      reason: 'muted',
      locale,
      voiceName: null,
      message: 'Voice feedback is muted in Settings.',
    };
  }
  if (!trimmed) {
    return { spoken: false, reason: 'empty', locale, voiceName: null };
  }

  const allowTeluguFallback = locale === 'te-IN' && (options.allowBackendFallback ?? true);

  if (!isTtsSupported()) {
    if (allowTeluguFallback) {
      return playTeluguSarvamFallback(trimmed, options);
    }
    return {
      spoken: false,
      reason: 'unsupported',
      locale,
      voiceName: null,
      message: 'Text-to-speech is not supported in this browser.',
    };
  }

  const voices = await waitForVoices(1500);
  const matchingVoice = selectBestVoice(voices, locale);

  // If Telugu has no browser voice installed, use Sarvam AI Bulbul via our backend proxy.
  if (allowTeluguFallback && !matchingVoice) {
    return playTeluguSarvamFallback(trimmed, options);
  }

  return runSpeakWithVoices(trimmed, locale, voices, options, false);
}

export function replayLast(options?: { enabled?: boolean }): TtsSpeakResult {
  if (!lastAnnouncement) {
    return {
      spoken: false,
      reason: 'empty',
      locale: 'en-IN',
      voiceName: null,
    };
  }
  return speak(lastAnnouncement.text, {
    lang: lastAnnouncement.locale,
    enabled: options?.enabled ?? true,
  });
}

export async function replayLastAsync(options?: { enabled?: boolean }): Promise<TtsSpeakResult> {
  if (!lastAnnouncement) {
    return {
      spoken: false,
      reason: 'empty',
      locale: 'en-IN',
      voiceName: null,
    };
  }
  return speakAsync(lastAnnouncement.text, {
    lang: lastAnnouncement.locale,
    enabled: options?.enabled ?? true,
  });
}

export const TTS_SAMPLE_MESSAGES: Record<LangCode, string> = {
  en: 'Voice feedback is active for DukaanMitra AI.',
  hi: 'दुकानमित्र एआई में आवाज़ सूचना चालू है।',
  te: 'దుకాణ్‌మిత్ర ఏఐ లో వాయిస్ సూచనలు సిద్ధంగా ఉన్నాయి.',
};

export const SETTINGS_SAVED_ANNOUNCEMENTS: Record<LangCode, string> = {
  en: 'Shop settings saved successfully.',
  hi: 'दुकान की सेटिंग्स सेव हो गई हैं।',
  te: 'షాప్ సెట్టింగ్స్ సేవ్ అయ్యాయి.',
};
