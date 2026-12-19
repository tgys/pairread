import type { LangCode } from '../types';

/** franc ISO 639-3 → our ISO 639-1 codes */
const ISO3_TO_LANG: Record<string, LangCode> = {
  eng: 'en',
  spa: 'es',
  fra: 'fr',
  deu: 'de',
  ita: 'it',
  por: 'pt',
  rus: 'ru',
  cmn: 'zh',
  zho: 'zh',
  jpn: 'ja',
  kor: 'ko',
  arb: 'ar',
  ara: 'ar',
  pol: 'pl',
  nld: 'nl',
  tur: 'tr',
  swe: 'sv',
  ell: 'el',
};

export interface DetectResult {
  lang: LangCode | null;
  iso3: string;
  reliable: boolean;
}

export async function detectLanguage(text: string): Promise<DetectResult> {
  const sample = text.replace(/\s+/g, ' ').trim().slice(0, 5000);
  if (sample.length < 20) {
    return { lang: null, iso3: 'und', reliable: false };
  }

  try {
    const { franc } = await import('franc-min');
    const iso3 = franc(sample, {
      minLength: 20,
      only: Object.keys(ISO3_TO_LANG),
    });

    if (!iso3 || iso3 === 'und') {
      return { lang: null, iso3: 'und', reliable: false };
    }

    const lang = ISO3_TO_LANG[iso3] ?? null;
    const reliable = sample.length >= 80 && lang !== null;
    return { lang, iso3, reliable };
  } catch {
    return { lang: null, iso3: 'und', reliable: false };
  }
}

export function sampleTextFromParagraphs(
  paragraphs: Array<{ text: string }>,
  maxChars = 4000,
): string {
  let out = '';
  for (const p of paragraphs) {
    out += p.text + '\n';
    if (out.length >= maxChars) break;
  }
  return out.slice(0, maxChars);
}
