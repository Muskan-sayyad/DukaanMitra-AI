import type { VoiceLangCode } from '../types/domain';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isVoiceSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export interface VoiceSessionCallbacks {
  onTranscript: (finalText: string, interimText: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}

export function startVoiceRecognition(
  lang: VoiceLangCode,
  callbacks: VoiceSessionCallbacks,
): (() => void) | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    callbacks.onError(
      'Voice recognition is not supported in this browser. Please use Chrome/Edge or type the bill command below.',
    );
    return null;
  }

  const recognition = new Ctor();
  recognition.lang = lang;
  recognition.continuous = true;
  recognition.interimResults = true;

  let accumulatedFinal = '';

  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const text = result[0]?.transcript ?? '';
      if (result.isFinal) {
        accumulatedFinal = `${accumulatedFinal} ${text}`.trim();
      } else {
        interim += text;
      }
    }
    callbacks.onTranscript(accumulatedFinal, interim.trim());
  };

  recognition.onerror = (event) => {
    const map: Record<string, string> = {
      'not-allowed': 'Microphone access was blocked. Allow microphone permission in your browser.',
      'no-speech': 'No speech detected. Speak clearly close to your mic and try again.',
      'audio-capture': 'No microphone was found on this device.',
      network: 'Speech recognition requires an internet connection in this browser.',
    };
    callbacks.onError(map[event.error] ?? `Voice error: ${event.error}`);
  };

  recognition.onend = () => {
    callbacks.onEnd();
  };

  try {
    recognition.start();
  } catch {
    callbacks.onError('Could not start microphone. Please try again.');
    return null;
  }

  return () => {
    try {
      recognition.stop();
    } catch {
      // Ignore if already stopped.
    }
  };
}
