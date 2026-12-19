import { getCachedTranslation } from './db';
import { isBadTranslation, translateText } from './translate';
import type { LangCode, Paragraph } from '../types';

export type TranslationMap = Record<string, string>;

export function sentenceKey(p: number, s: number): string {
  return `${p}:${s}`;
}

export function collectSentences(
  paragraphs: Paragraph[],
): Array<{ key: string; text: string }> {
  const items: Array<{ key: string; text: string }> = [];
  for (const para of paragraphs) {
    para.sentences.forEach((text, s) => {
      const trimmed = text.trim();
      if (trimmed) {
        items.push({ key: sentenceKey(para.index, s), text: trimmed });
      }
    });
  }
  return items;
}

function isUsableCached(translation: string | null): translation is string {
  if (!translation) return false;
  if (isBadTranslation(translation)) return false;
  return true;
}

/** Load cached translations for these paragraphs without hitting the network. */
export async function loadCachedTranslations(
  paragraphs: Paragraph[],
  sourceLang: LangCode,
  targetLang: LangCode,
): Promise<{ map: TranslationMap; pending: number; total: number }> {
  const items = collectSentences(paragraphs);
  const map: TranslationMap = {};
  const results = await Promise.all(
    items.map(async (item) => {
      const cached = await getCachedTranslation(
        sourceLang,
        targetLang,
        item.text,
      );
      return { key: item.key, cached };
    }),
  );
  let pending = 0;
  for (const { key, cached } of results) {
    if (isUsableCached(cached)) {
      map[key] = cached;
    } else {
      pending += 1;
    }
  }
  return { map, pending, total: items.length };
}

export async function pretranslateParagraphs(
  paragraphs: Paragraph[],
  sourceLang: LangCode,
  targetLang: LangCode,
  onProgress: (done: number, total: number, resumed: boolean) => void,
  signal?: AbortSignal,
  onBatch?: (chunk: TranslationMap) => void,
): Promise<TranslationMap> {
  const items = collectSentences(paragraphs);
  const total = items.length;
  const map: TranslationMap = {};

  if (total === 0) {
    onProgress(0, 0, false);
    return map;
  }

  const cacheHits = await Promise.all(
    items.map(async (item) => {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const cached = await getCachedTranslation(
        sourceLang,
        targetLang,
        item.text,
      );
      return { item, cached };
    }),
  );

  const pending: Array<{ key: string; text: string }> = [];
  const cachedChunk: TranslationMap = {};
  for (const { item, cached } of cacheHits) {
    if (isUsableCached(cached)) {
      map[item.key] = cached;
      cachedChunk[item.key] = cached;
    } else {
      pending.push(item);
    }
  }
  if (Object.keys(cachedChunk).length) onBatch?.(cachedChunk);

  let done = total - pending.length;
  const resumed = done > 0 && pending.length > 0;
  onProgress(done, total, resumed);

  if (pending.length === 0) {
    onProgress(total, total, false);
    return map;
  }

  const BATCH = 8;
  for (let i = 0; i < pending.length; i += BATCH) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const slice = pending.slice(i, i + BATCH);
    const results = await Promise.all(
      slice.map(async (item) => {
        try {
          const translation = await translateText(
            item.text,
            sourceLang,
            targetLang,
          );
          return { key: item.key, translation };
        } catch {
          return {
            key: item.key,
            translation: '⚠ Translation unavailable — try again shortly.',
          };
        }
      }),
    );
    const chunk: TranslationMap = {};
    for (const r of results) {
      map[r.key] = r.translation;
      chunk[r.key] = r.translation;
    }
    onBatch?.(chunk);
    done = Math.min(total, done + slice.length);
    onProgress(done, total, resumed);
  }

  return map;
}

/** @deprecated use pretranslateParagraphs */
export async function pretranslateBook(
  paragraphs: Paragraph[],
  sourceLang: LangCode,
  targetLang: LangCode,
  onProgress: (done: number, total: number, resumed: boolean) => void,
  signal?: AbortSignal,
): Promise<TranslationMap> {
  return pretranslateParagraphs(
    paragraphs,
    sourceLang,
    targetLang,
    onProgress,
    signal,
  );
}
