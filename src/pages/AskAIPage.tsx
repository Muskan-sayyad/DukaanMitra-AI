import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  User,
  Volume2,
} from 'lucide-react';
import { LANG_META } from '../data/translations';
import { askShopAI } from '../services/api';
import {
  detectSpeechLanguage,
  speakAsync,
  stop as stopSpeech,
} from '../services/ttsService';
import { startVoiceRecognition } from '../services/voiceService';
import { useShop } from '../store/ShopContext';
import type { ChatMessage, LangCode } from '../types/domain';
import { OFFLINE_AI_MESSAGE } from '../utils/connectivity';

const STARTER_QUESTIONS: Record<LangCode, string[]> = {
  en: [
    'Who has the highest pending credit balance right now?',
    'Which items should I reorder urgently based on stock?',
    'What is my total profit and average bill value?',
  ],
  hi: [
    'सबसे ज़्यादा उधार किस ग्राहक का बाकी है?',
    'कौन सा सामान जल्दी ख़त्म होने वाला है?',
    'मेरी कुल बिक्री और मुनाफा कितना हुआ?',
  ],
  te: [
    'ఎక్కువ బాకీ ఉన్న కస్టమర్ ఎవరు?',
    'తక్కువ స్టాక్ ఉన్న సరుకులు ఏవి?',
    'నా మొత్తం అమ్మకాలు మరియు లాభం ఎంత?',
  ],
};

const DEFAULT_WELCOME_MESSAGE =
  'Namaste! Ask me anything about your sales, profit margins, low-stock items, or pending customer balances in English, Hindi, or Telugu.';

function createWelcomeMessage(lang: LangCode): ChatMessage {
  return {
    id: `welcome-${Date.now()}`,
    role: 'assistant',
    content: DEFAULT_WELCOME_MESSAGE,
    language: 'en',
    followUps: STARTER_QUESTIONS[lang],
    createdAt: new Date().toISOString(),
  };
}

export const AskAIPage: React.FC = () => {
  const { state, lang, isOnline, voiceFeedbackEnabled } = useShop();
  // Updated automatically from backend language detection — no manual picker needed.
  const [detectedLang, setDetectedLang] = useState<LangCode>(lang);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [createWelcomeMessage('en')]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');

  // Per-message TTS playback state so replay always reads the exact selected AI response.
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [playedMsgIds, setPlayedMsgIds] = useState<Record<string, boolean>>({});
  const [ttsErrors, setTtsErrors] = useState<Record<string, string>>({});

  const stopRef = useRef<(() => void) | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  useEffect(() => {
    return () => {
      stopRef.current?.();
      stopSpeech();
    };
  }, []);

  const handleStopSpeaking = () => {
    stopSpeech();
    setSpeakingMsgId(null);
  };

  const handleReadMessage = async (msg: ChatMessage) => {
    if (msg.isError || !msg.content.trim()) return;

    setTtsErrors((prev) => {
      const next = { ...prev };
      delete next[msg.id];
      return next;
    });

    const targetLang = msg.language ?? detectSpeechLanguage(msg.content, detectedLang);
    setSpeakingMsgId(msg.id);

    const result = await speakAsync(msg.content, {
      lang: targetLang,
      enabled: voiceFeedbackEnabled,
      isError: false,
      requireMatchingVoice: targetLang !== 'en',
      onEnd: () => {
        setSpeakingMsgId((current) => (current === msg.id ? null : current));
      },
      onError: () => {
        setSpeakingMsgId((current) => (current === msg.id ? null : current));
        setTtsErrors((prev) => ({
          ...prev,
          [msg.id]: 'Audio playback failed in this browser.',
        }));
      },
    });

    if (!result.spoken) {
      setSpeakingMsgId((current) => (current === msg.id ? null : current));
      setTtsErrors((prev) => ({
        ...prev,
        [msg.id]:
          result.message ||
          (result.reason === 'muted'
            ? 'Voice feedback is turned OFF in Settings.'
            : 'Unable to read this message aloud in this browser.'),
      }));
      return;
    }

    setPlayedMsgIds((prev) => ({ ...prev, [msg.id]: true }));
  };

  const handleNewChat = () => {
    if (loading) return;
    stopRef.current?.();
    handleStopSpeaking();
    setListening(false);
    setVoiceError('');
    setInput('');
    setTtsErrors({});
    setPlayedMsgIds({});
    setDetectedLang(lang);
    setMessages([createWelcomeMessage('en')]);
  };

  const sendQuestion = async (textOverride?: string) => {
    const q = (textOverride ?? input).trim();
    if (!q || loading) return;

    const priorMessages = messages;
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: q,
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setVoiceError('');

    if (!isOnline) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: OFFLINE_AI_MESSAGE,
          isError: true,
          createdAt: new Date().toISOString(),
        },
      ]);
      return;
    }

    setLoading(true);

    try {
      const res = await askShopAI({
        question: q,
        language: detectedLang,
        state,
        history: priorMessages,
      });
      const responseLang =
        res.detectedLanguage ?? detectSpeechLanguage(res.answer, detectedLang);
      if (res.detectedLanguage) {
        setDetectedLang(res.detectedLanguage);
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.answer,
          language: responseLang,
          highlights: res.highlights,
          followUps: res.followUps,
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: err instanceof Error ? err.message : 'Unable to reach AI assistant.',
          isError: true,
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const toggleVoice = () => {
    if (listening) {
      stopRef.current?.();
      setListening(false);
      return;
    }
    setVoiceError('');
    const stop = startVoiceRecognition(LANG_META[detectedLang].voiceCode, {
      onTranscript: (finalText, interim) => {
        setInput(`${finalText} ${interim}`.trim());
      },
      onError: (msg) => {
        setVoiceError(msg);
        setListening(false);
      },
      onEnd: () => setListening(false),
    });
    if (stop) {
      stopRef.current = stop;
      setListening(true);
    }
  };

  return (
    <div className="flex h-[calc(100vh-180px)] min-h-[520px] flex-col gap-4 lg:h-[calc(100vh-90px)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#18221e]">
            Ask Your Shop AI
          </h1>
          <p className="text-sm text-[#5a6761]">
            Ask in Telugu, Hindi, English, or mixed — language is detected automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={handleNewChat}
          disabled={loading}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#e4e1d8] bg-white px-3.5 py-2 text-xs font-bold text-[#0f5f51] transition hover:border-[#0f5f51] hover:bg-[#e6f2ef]/50 disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          New Chat
        </button>
      </div>

      {/* Chat Thread */}
      <div className="flex-1 space-y-4 overflow-y-auto rounded-3xl border border-[#e4e1d8] bg-white p-4 sm:p-5">
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const isThisSpeaking = speakingMsgId === msg.id;
          const hasPlayed = Boolean(playedMsgIds[msg.id]);
          const msgTtsError = ttsErrors[msg.id];
          const msgLang = msg.language ?? detectSpeechLanguage(msg.content, detectedLang);

          return (
            <div key={msg.id} className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}>
              {!isUser && (
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0f5f51] text-white">
                  <Bot className="h-4 w-4" />
                </div>
              )}
              <div
                className={`max-w-[85%] space-y-2 rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  isUser
                    ? 'bg-[#0f5f51] text-white'
                    : msg.isError
                      ? 'border border-rose-200 bg-rose-50 text-rose-800'
                      : 'bg-[#f6f5f0] text-[#18221e]'
                }`}
              >
                <p className="whitespace-pre-wrap">{msg.content}</p>
                {msg.highlights && msg.highlights.length > 0 && (
                  <ul className="space-y-1 border-t border-[#e4e1d8] pt-2 text-xs font-semibold text-[#0b4a3f]">
                    {msg.highlights.map((h, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-[#ea580c]" />
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Per-message Read Aloud / Stop / Replay controls for AI responses */}
                {!isUser && !msg.isError && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-[#e4e1d8]/80 pt-2">
                    {isThisSpeaking ? (
                      <>
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#e6f2ef] px-2.5 py-1 text-[11px] font-bold text-[#0b4a3f]">
                          <Volume2 className="h-3 w-3 animate-pulse" />
                          Speaking…
                        </span>
                        <button
                          type="button"
                          onClick={handleStopSpeaking}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100"
                        >
                          <Square className="h-3 w-3 fill-current" />
                          Stop
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleReadMessage(msg)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#d9d5c8] bg-white px-2.5 py-1 text-[11px] font-bold text-[#0b4a3f] transition hover:border-[#0f5f51] hover:bg-[#e6f2ef]"
                        aria-label={hasPlayed ? 'Replay AI response' : 'Read AI response aloud'}
                      >
                        {hasPlayed ? (
                          <>
                            <RotateCcw className="h-3 w-3" />
                            Replay ({LANG_META[msgLang].nativeLabel})
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3 w-3" />
                            Read Aloud ({LANG_META[msgLang].nativeLabel})
                          </>
                        )}
                      </button>
                    )}

                    {isThisSpeaking && (
                      <button
                        type="button"
                        onClick={() => void handleReadMessage(msg)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#d9d5c8] bg-white px-2.5 py-1 text-[11px] font-bold text-[#5a6761] hover:border-[#0f5f51] hover:text-[#0b4a3f]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Replay
                      </button>
                    )}
                  </div>
                )}

                {msgTtsError && (
                  <div className="flex items-start gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>{msgTtsError}</span>
                  </div>
                )}

                {msg.followUps && msg.followUps.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {msg.followUps.map((f, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => void sendQuestion(f)}
                        className="cursor-pointer rounded-full border border-[#d9d5c8] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0f5f51] transition hover:border-[#0f5f51]"
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {isUser && (
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#fff2e8] text-[#c2410c]">
                  <User className="h-4 w-4" />
                </div>
              )}
            </div>
          );
        })}

        {loading && (
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0f5f51] text-white">
              <Bot className="h-4 w-4" />
            </div>
            <div className="inline-flex items-center gap-2 rounded-2xl bg-[#f6f5f0] px-4 py-2.5 text-xs font-semibold text-[#5a6761]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0f5f51]" />
              Analyzing live shop records...
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {voiceError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          {voiceError}
        </div>
      )}

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendQuestion();
        }}
        className="flex items-center gap-2 rounded-2xl border border-[#e4e1d8] bg-white p-2 shadow-sm"
      >
        <button
          type="button"
          onClick={toggleVoice}
          className={`flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl transition ${
            listening
              ? 'bg-[#ea580c] text-white'
              : 'bg-[#f6f5f0] text-[#5a6761] hover:bg-[#e6f2ef] hover:text-[#0f5f51]'
          }`}
          title={`Ask by voice (${LANG_META[detectedLang].voiceCode})`}
        >
          {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
        </button>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about sales, profits, low stock, or customer dues..."
          className="min-w-0 flex-1 bg-transparent px-2 py-2 text-sm outline-none"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[#0f5f51] px-4 text-sm font-bold text-white transition hover:bg-[#0b4a3f] disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
          <span className="hidden sm:inline">Ask</span>
        </button>
      </form>
    </div>
  );
};
