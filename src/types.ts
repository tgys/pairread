export type LangCode =
  | 'en'
  | 'es'
  | 'fr'
  | 'de'
  | 'it'
  | 'pt'
  | 'ru'
  | 'zh'
  | 'ja'
  | 'ko'
  | 'ar'
  | 'pl'
  | 'nl'
  | 'tr'
  | 'sv'
  | 'el';

export interface LanguageOption {
  code: LangCode;
  name: string;
  nativeName: string;
}

export interface BookMeta {
  id: string;
  title: string;
  sourceLang: LangCode;
  targetLang: LangCode;
  fileName: string;
  fileType: 'epub' | 'pdf' | 'txt' | 'md';
  createdAt: number;
  updatedAt: number;
  progressIndex: number;
  bookmarkIndexes: number[];
  charCount: number;
  paragraphCount: number;
}

export interface Paragraph {
  id: string;
  index: number;
  text: string;
  sentences: string[];
}

export interface BookContent {
  bookId: string;
  paragraphs: Paragraph[];
}

export interface TranslationCacheEntry {
  key: string;
  sourceLang: LangCode;
  targetLang: LangCode;
  source: string;
  translation: string;
  updatedAt: number;
}

export interface AppSettings {
  nativeLang: LangCode;
  learningLang: LangCode;
  ttsRate: number;
  fontSize: number;
  layout: 'side' | 'stacked';
  /**
   * Preferred Piper voice id per language (must match that language).
   * Example: { en: 'en_US-lessac-medium', es: 'es_ES-davefx-medium' }
   */
  piperVoiceByLang: Partial<Record<LangCode, string>>;
  /**
   * Preferred browser SpeechSynthesis voice name per language.
   * Used when Piper has no model for that language (e.g. Japanese/Korean).
   */
  browserVoiceByLang: Partial<Record<LangCode, string>>;
}

export interface SentencePairData {
  paragraphIndex: number;
  sentenceIndex: number;
  source: string;
  translation: string | null;
  loading: boolean;
}
