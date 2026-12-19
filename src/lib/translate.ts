import { cacheTranslation, getCachedTranslation } from './db';
import type { LangCode } from '../types';

const queue: Array<() => void> = [];
let active = 0;
/** Parallelism for free web translators; keep modest to avoid blocks. */
const MAX_CONCURRENT = 6;

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const run = () => {
      active++;
      fn()
        .then(resolve, reject)
        .finally(() => {
          active--;
          const next = queue.shift();
          if (next) next();
        });
    };
    if (active < MAX_CONCURRENT) run();
    else queue.push(run);
  });
}

/** Reject quota banners, HTML error pages, and other non-translations. */
export function isBadTranslation(text: string | null | undefined): boolean {
  if (!text) return true;
  const t = text.trim();
  if (!t) return true;
  if (t.startsWith('⚠')) return true;
  if (/^MYMEMORY WARNING/i.test(t)) return true;
  if (/NEXT AVAILABLE IN/i.test(t) && /TRANSLAT/i.test(t)) return true;
  if (/^<!DOCTYPE html/i.test(t) || /<html[\s>]/i.test(t)) return true;
  if (/Visit https:\/\/portal\.libretranslate/i.test(t)) return true;
  return false;
}

/**
 * Google's undocumented gtx endpoint — same quality users compare against,
 * and it works from the browser (MyMemory free quota burns out quickly).
 */
async function fetchGoogle(
  text: string,
  sourceLang: LangCode,
  targetLang: LangCode,
): Promise<string> {
  const url =
    'https://translate.googleapis.com/translate_a/single?' +
    new URLSearchParams({
      client: 'gtx',
      sl: sourceLang,
      tl: targetLang,
      dt: 't',
      q: text.slice(0, 4500),
    });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Google Translate failed (${res.status})`);
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new Error('Bad Google Translate response');
  }
  const translated = (data[0] as unknown[])
    .map((seg) => (Array.isArray(seg) ? seg[0] : null))
    .filter((s): s is string => typeof s === 'string' && s.length > 0)
    .join('');
  if (!translated.trim()) throw new Error('Empty Google Translate response');
  return translated.trim();
}

async function fetchMyMemory(
  text: string,
  sourceLang: LangCode,
  targetLang: LangCode,
): Promise<string> {
  const url =
    'https://api.mymemory.translated.net/get?' +
    new URLSearchParams({
      q: text.slice(0, 450),
      langpair: `${sourceLang}|${targetLang}`,
    });
  const res = await fetch(url);
  const data = (await res.json()) as {
    responseStatus?: number;
    responseData?: { translatedText?: string };
    matches?: Array<{ translation?: string; quality?: number | string }> | string;
  };
  if (res.status === 429 || data.responseStatus === 429) {
    throw new Error('MyMemory quota exceeded');
  }
  if (!res.ok) throw new Error(`Translation failed (${res.status})`);

  const primary = data.responseData?.translatedText?.trim();
  if (primary && !isBadTranslation(primary)) return primary;

  const matches = Array.isArray(data.matches) ? data.matches : [];
  const match = matches
    .map((m) => ({
      t: m.translation?.trim() ?? '',
      q: Number(m.quality ?? 0),
    }))
    .filter((m) => m.t && !isBadTranslation(m.t))
    .sort((a, b) => b.q - a.q)[0]?.t;
  if (match) return match;
  throw new Error('No translation returned');
}

/** LibreTranslate public instance as last-resort fallback */
async function fetchLibre(
  text: string,
  sourceLang: LangCode,
  targetLang: LangCode,
): Promise<string> {
  const res = await fetch('https://libretranslate.com/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      q: text.slice(0, 2000),
      source: sourceLang,
      target: targetLang,
      format: 'text',
    }),
  });
  if (!res.ok) throw new Error(`LibreTranslate failed (${res.status})`);
  const data = (await res.json()) as { translatedText?: string; error?: string };
  if (data.error) throw new Error(data.error);
  if (!data.translatedText || isBadTranslation(data.translatedText)) {
    throw new Error('Empty LibreTranslate response');
  }
  return data.translatedText.trim();
}

export async function translateText(
  text: string,
  sourceLang: LangCode,
  targetLang: LangCode,
): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) return '';
  if (sourceLang === targetLang) return trimmed;

  const cached = await getCachedTranslation(sourceLang, targetLang, trimmed);
  if (cached && !isBadTranslation(cached)) return cached;

  return enqueue(async () => {
    const again = await getCachedTranslation(sourceLang, targetLang, trimmed);
    if (again && !isBadTranslation(again)) return again;

    const errors: string[] = [];
    for (const fn of [fetchGoogle, fetchMyMemory, fetchLibre]) {
      try {
        const translation = await fn(trimmed, sourceLang, targetLang);
        if (isBadTranslation(translation)) {
          errors.push(`${fn.name}: rejected bad payload`);
          continue;
        }
        await cacheTranslation(sourceLang, targetLang, trimmed, translation);
        return translation;
      } catch (e) {
        errors.push(
          `${fn.name}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    throw new Error(errors.join(' · ') || 'Translation failed');
  });
}

/** Rough word-level pairing via per-token translation for short sentences. */
export async function alignWords(
  source: string,
  translation: string,
  sourceLang: LangCode,
  targetLang: LangCode,
): Promise<Array<{ source: string; target: string }>> {
  const srcTokens = source.match(/\S+/g) ?? [];
  const tgtTokens = translation.match(/\S+/g) ?? [];
  if (!srcTokens.length || !tgtTokens.length) return [];

  // For short sentences, translate tokens individually when counts differ a lot
  if (srcTokens.length <= 12) {
    const pairs: Array<{ source: string; target: string }> = [];
    for (const token of srcTokens) {
      const clean = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      if (!clean) {
        pairs.push({ source: token, target: '' });
        continue;
      }
      try {
        const t = await translateText(clean, sourceLang, targetLang);
        pairs.push({ source: token, target: t });
      } catch {
        pairs.push({ source: token, target: '—' });
      }
    }
    return pairs;
  }

  // Fallback: proportional slice of translation tokens
  const pairs: Array<{ source: string; target: string }> = [];
  for (let i = 0; i < srcTokens.length; i++) {
    const start = Math.floor((i / srcTokens.length) * tgtTokens.length);
    const end = Math.floor(((i + 1) / srcTokens.length) * tgtTokens.length);
    pairs.push({
      source: srcTokens[i],
      target: tgtTokens.slice(start, Math.max(end, start + 1)).join(' '),
    });
  }
  return pairs;
}
