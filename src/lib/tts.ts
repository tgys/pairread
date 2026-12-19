import type { LangCode } from '../types';

export const LANG_BCP47: Record<LangCode, string> = {
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  it: 'it-IT',
  pt: 'pt-PT',
  ru: 'ru-RU',
  zh: 'zh-CN',
  ja: 'ja-JP',
  ko: 'ko-KR',
  ar: 'ar-SA',
  pl: 'pl-PL',
  nl: 'nl-NL',
  tr: 'tr-TR',
  sv: 'sv-SE',
  el: 'el-GR',
};

export function canSpeak(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function stopSpeaking(): void {
  if (canSpeak()) window.speechSynthesis.cancel();
}

/** True while the browser TTS engine is actively speaking (not paused). */
export function isBrowserSpeaking(): boolean {
  if (!canSpeak()) return false;
  const s = window.speechSynthesis;
  return s.speaking && !s.paused;
}

/** Soft-pause browser TTS if it’s speaking. */
export function pauseSpeaking(): boolean {
  if (!isBrowserSpeaking()) return false;
  window.speechSynthesis.pause();
  return true;
}

export function listVoices(): SpeechSynthesisVoice[] {
  if (!canSpeak()) return [];
  return window.speechSynthesis.getVoices();
}

export function voicesForLang(lang: LangCode): SpeechSynthesisVoice[] {
  const bcp = LANG_BCP47[lang] ?? lang;
  const all = listVoices();
  const exact = all.filter((v) => v.lang === bcp || v.lang.replace('_', '-') === bcp);
  const prefix = all.filter(
    (v) =>
      v.lang.toLowerCase().startsWith(lang.toLowerCase()) ||
      v.lang.toLowerCase().startsWith(bcp.slice(0, 2).toLowerCase()),
  );
  const seen = new Set<string>();
  const out: SpeechSynthesisVoice[] = [];
  for (const v of [...exact, ...prefix]) {
    const id = `${v.name}|${v.lang}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(v);
  }
  // Prefer local / non-remote voices first when available
  return out.sort((a, b) => Number(b.localService) - Number(a.localService));
}

export function pickVoice(
  lang: LangCode,
  preferredName?: string | null,
): SpeechSynthesisVoice | null {
  const voices = voicesForLang(lang);
  if (!voices.length) return null;
  if (preferredName) {
    const match = voices.find((v) => v.name === preferredName);
    if (match) return match;
  }
  return voices[0] ?? null;
}

export function speakText(
  text: string,
  lang: LangCode,
  rate = 1,
  onEnd?: () => void,
  onBoundary?: (charIndex: number) => void,
  voiceName?: string | null,
): void {
  if (!canSpeak()) {
    onEnd?.();
    return;
  }
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = LANG_BCP47[lang] ?? lang;
  utter.rate = Math.min(2, Math.max(0.5, rate));
  const voice = pickVoice(lang, voiceName);
  if (voice) {
    utter.voice = voice;
    utter.lang = voice.lang;
  }

  utter.onend = () => onEnd?.();
  utter.onerror = () => onEnd?.();
  utter.onboundary = (e) => {
    if (e.name === 'word' || e.name === 'sentence') {
      onBoundary?.(e.charIndex);
    }
  };
  window.speechSynthesis.speak(utter);
}

export type QueueItem = {
  key: string;
  text: string;
};

/** Speak a queue of texts in order (e.g. page translations). */
export function speakQueue(
  items: QueueItem[],
  lang: LangCode,
  rate = 1,
  voiceName: string | null | undefined,
  onItem: (key: string | null) => void,
  onDone: () => void,
): void {
  if (!canSpeak() || !items.length) {
    onItem(null);
    onDone();
    return;
  }

  let i = 0;
  const playNext = () => {
    if (i >= items.length) {
      onItem(null);
      onDone();
      return;
    }
    const item = items[i++];
    onItem(item.key);
    const utter = new SpeechSynthesisUtterance(item.text);
    utter.lang = LANG_BCP47[lang] ?? lang;
    utter.rate = Math.min(2, Math.max(0.5, rate));
    const voice = pickVoice(lang, voiceName);
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    }
    utter.onend = () => playNext();
    utter.onerror = () => playNext();
    window.speechSynthesis.speak(utter);
  };

  window.speechSynthesis.cancel();
  // Chrome sometimes drops the first utterance after cancel; tiny delay helps
  window.setTimeout(playNext, 40);
}

/** Ensure voices are loaded (Chrome loads them async). */
export function warmVoices(onReady?: () => void): void {
  if (!canSpeak()) return;
  const ready = () => onReady?.();
  const voices = window.speechSynthesis.getVoices();
  if (voices.length) ready();
  window.speechSynthesis.onvoiceschanged = () => {
    window.speechSynthesis.getVoices();
    ready();
  };
}
