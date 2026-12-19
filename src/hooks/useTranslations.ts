import { useEffect, useState } from 'react';
import type { TranslationMap } from '../lib/pretranslate';
import type { LangCode, Paragraph } from '../types';

/** Holds a finished translation map prepared before the reader opens. */
export function useTranslations(
  paragraphs: Paragraph[],
  sourceLang: LangCode,
  targetLang: LangCode,
  initial: TranslationMap,
) {
  const [map, setMap] = useState<TranslationMap>(initial);

  useEffect(() => {
    setMap(initial);
  }, [initial, sourceLang, targetLang, paragraphs]);

  return { translations: map, loading: {} as Record<string, boolean> };
}
