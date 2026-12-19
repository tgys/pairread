import { translateText } from './translate';
import type { LangCode } from '../types';

export interface DictionaryResult {
  word: string;
  phonetic?: string;
  meanings: Array<{
    partOfSpeech: string;
    definitions: string[];
  }>;
  translation?: string;
  source: 'dictionary' | 'translate';
}

function cleanWord(word: string): string {
  return word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').trim();
}

async function fetchEnglishDict(word: string): Promise<DictionaryResult | null> {
  const res = await fetch(
    `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`,
  );
  if (!res.ok) return null;
  const data = (await res.json()) as Array<{
    word: string;
    phonetic?: string;
    phonetics?: Array<{ text?: string }>;
    meanings?: Array<{
      partOfSpeech?: string;
      definitions?: Array<{ definition?: string }>;
    }>;
  }>;
  const entry = data[0];
  if (!entry) return null;
  return {
    word: entry.word,
    phonetic:
      entry.phonetic ||
      entry.phonetics?.find((p) => p.text)?.text,
    meanings: (entry.meanings ?? []).map((m) => ({
      partOfSpeech: m.partOfSpeech ?? '',
      definitions: (m.definitions ?? [])
        .map((d) => d.definition ?? '')
        .filter(Boolean)
        .slice(0, 3),
    })),
    source: 'dictionary',
  };
}

export async function lookupWord(
  rawWord: string,
  sourceLang: LangCode,
  targetLang: LangCode,
  sentenceContext?: string,
): Promise<DictionaryResult> {
  const word = cleanWord(rawWord);
  if (!word) {
    return { word: rawWord, meanings: [], source: 'translate' };
  }

  if (sourceLang === 'en') {
    try {
      const dict = await fetchEnglishDict(word.toLowerCase());
      if (dict) {
        if (targetLang !== 'en') {
          try {
            dict.translation = await translateText(word, 'en', targetLang);
          } catch {
            /* ignore */
          }
        }
        return dict;
      }
    } catch {
      /* fall through */
    }
  }

  const toTranslate = sentenceContext
    ? `"${word}" in context: ${sentenceContext.slice(0, 200)}`
    : word;

  let translation: string;
  try {
    translation = await translateText(word, sourceLang, targetLang);
  } catch {
    translation = await translateText(toTranslate, sourceLang, targetLang);
  }

  return {
    word,
    translation,
    meanings: [
      {
        partOfSpeech: 'translation',
        definitions: [
          targetLang === sourceLang
            ? word
            : `${word} → ${translation}`,
        ],
      },
    ],
    source: 'translate',
  };
}
