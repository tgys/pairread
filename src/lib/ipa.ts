import type { LangCode } from '../types';
import { tokenizeWords } from './wordTiming';

/**
 * Languages `@piper-plus/g2p` can phonemize (preferred — smaller / faster).
 * Everything else falls back to eSpeak NG via `ephone`.
 */
export const IPA_G2P_LANGS = new Set<LangCode>([
  'en',
  'es',
  'fr',
  'pt',
  'sv',
  'ko',
  'zh',
  'ja',
]);

/** Languages covered by the eSpeak (`ephone`) fallback. */
export const IPA_ESPEAK_LANGS = new Set<LangCode>([
  'nl',
  'de',
  'it',
  'ru',
  'pl',
  'ar',
  'tr',
  'el',
  // Also usable if piper-plus is unavailable for these:
  'en',
  'es',
  'fr',
  'pt',
  'sv',
  'ko',
  'zh',
  'ja',
]);

export type G2pLang = 'en' | 'es' | 'fr' | 'pt' | 'sv' | 'ko' | 'zh' | 'ja';

export function supportsIpa(lang: LangCode): boolean {
  return IPA_G2P_LANGS.has(lang) || IPA_ESPEAK_LANGS.has(lang);
}

export function usesEspeakFallback(lang: LangCode): boolean {
  return !IPA_G2P_LANGS.has(lang) && IPA_ESPEAK_LANGS.has(lang);
}

export type IpaWord = {
  word: string;
  /** Display IPA (no slashes), empty if unknown. */
  ipa: string;
  /** Individual phoneme symbols (stress marks included). */
  tokens: string[];
};

type G2PInstance = {
  phonemize: (
    text: string,
    options?: { language?: string },
  ) => { tokens: string[]; language: string };
};

type EphoneModule = {
  setVoice: (name: string) => unknown;
  textToIpa: (text: string) => string;
};

const g2pByLang = new Map<string, Promise<G2PInstance | null>>();
let unmapTokenFn: ((t: string) => string) | null = null;
let g2pModulePromise: Promise<typeof import('@piper-plus/g2p')> | null = null;

/** One ephone instance per language-pack id (packs can share voices). */
const ephoneByPack = new Map<string, Promise<EphoneModule | null>>();

/** Per-word cache: `${lang}|${core.toLowerCase()}` → IpaWord fields. */
const wordCache = new Map<string, { ipa: string; tokens: string[] }>();

async function loadModule() {
  if (!g2pModulePromise) {
    g2pModulePromise = import('@piper-plus/g2p');
  }
  const mod = await g2pModulePromise;
  unmapTokenFn = mod.unmapToken;
  return mod;
}

async function loadG2P(lang: LangCode): Promise<G2PInstance | null> {
  if (!IPA_G2P_LANGS.has(lang)) return null;
  let pending = g2pByLang.get(lang);
  if (!pending) {
    pending = (async () => {
      try {
        const mod = await loadModule();
        return await mod.G2P.create({ languages: [lang as G2pLang] });
      } catch (err) {
        console.warn('IPA G2P failed to load', err);
        return null;
      }
    })();
    g2pByLang.set(lang, pending);
  }
  return pending;
}

/** Which ephone language pack to load for a fallback language. */
function ephonePackId(lang: LangCode): string {
  switch (lang) {
    case 'nl':
    case 'de':
      return 'gmw';
    case 'it':
    case 'es':
    case 'fr':
    case 'pt':
      return 'roa';
    case 'ru':
    case 'pl':
      return 'zlx';
    case 'ja':
      return 'jpx';
    case 'zh':
      return 'sit';
    case 'en':
      return 'en_us';
    default:
      // ar, tr, el, sv, ko, …
      return 'all';
  }
}

/** espeak voice name for a LangCode. */
function ephoneVoice(lang: LangCode): string {
  switch (lang) {
    case 'zh':
      return 'cmn';
    case 'en':
      return 'en-us';
    default:
      return lang;
  }
}

async function loadEphone(lang: LangCode): Promise<EphoneModule | null> {
  if (!IPA_ESPEAK_LANGS.has(lang)) return null;
  const packId = ephonePackId(lang);
  let pending = ephoneByPack.get(packId);
  if (!pending) {
    pending = (async () => {
      try {
        const mod = await import('ephone');
        const pack =
          packId === 'gmw'
            ? mod.gmw
            : packId === 'roa'
              ? mod.roa
              : packId === 'zlx'
                ? mod.zlx
                : packId === 'jpx'
                  ? mod.jpx
                  : packId === 'sit'
                    ? mod.sit
                    : packId === 'en_us'
                      ? mod.en_us
                      : mod.all;
        return (await mod.default(pack)) as EphoneModule;
      } catch (err) {
        console.warn('IPA eSpeak (ephone) failed to load', err);
        return null;
      }
    })();
    ephoneByPack.set(packId, pending);
  }
  return pending;
}

async function loadBackend(
  lang: LangCode,
): Promise<
  | { kind: 'g2p'; g2p: G2PInstance }
  | { kind: 'espeak'; ephone: EphoneModule; voice: string }
  | null
> {
  if (IPA_G2P_LANGS.has(lang)) {
    const g2p = await loadG2P(lang);
    if (g2p) return { kind: 'g2p', g2p };
  }
  const ephone = await loadEphone(lang);
  if (ephone) return { kind: 'espeak', ephone, voice: ephoneVoice(lang) };
  return null;
}

/** Warm IPA backends so the IPA tab isn't cold. */
export function preloadG2P(lang?: LangCode): void {
  if (lang && supportsIpa(lang)) void loadBackend(lang);
  else void loadModule();
}

function displayToken(raw: string): string {
  if (!raw) return raw;
  if (raw === '^' || raw === '$' || raw === '_') return '';
  const mapped = unmapTokenFn?.(raw) ?? raw;
  if (/^[\uE000-\uF8FF]$/u.test(mapped)) return '';
  return mapped;
}

/**
 * Multi-character IPA units G2P / eSpeak often emit as separate tokens.
 * Longest-first so `tʃ` wins over lone `t` / `ʃ`.
 */
const IPA_DIGRAPHS = [
  'tʃ',
  'dʒ',
  'ts',
  'dz',
  'aɪ',
  'eɪ',
  'ɔɪ',
  'aʊ',
  'oʊ',
  'əʊ',
  'ɪə',
  'eə',
  'ʊə',
  'ɑɪ',
  'rr',
] as const;

function mergeDigraphs(tokens: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length; ) {
    const a = tokens[i];
    const b = tokens[i + 1];
    if (b) {
      const pair = `${a}${b}`;
      if ((IPA_DIGRAPHS as readonly string[]).includes(pair)) {
        out.push(pair);
        i += 2;
        continue;
      }
    }
    out.push(a);
    i += 1;
  }
  return out;
}

function tokensToIpa(tokens: string[]): { ipa: string; tokens: string[] } {
  const clean: string[] = [];
  for (const t of tokens) {
    const d = displayToken(t);
    if (!d || /^\s+$/.test(d)) continue;
    if (/^[.,!?;:'"«»¿¡…—–-]+$/.test(d)) continue;
    clean.push(d);
  }
  const merged = mergeDigraphs(clean);
  return { ipa: merged.join(''), tokens: merged };
}

/** Split an eSpeak IPA string into hoverable symbols. */
function splitIpaString(ipa: string): { ipa: string; tokens: string[] } {
  const cleaned = [...ipa].filter(
    (c) => !/[\s.,!?;:'"«»¿¡…—–-]/.test(c),
  );
  const tokens = mergeDigraphs(cleaned);
  return { ipa: tokens.join(''), tokens };
}

function coreWord(token: string): string {
  return token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

function cacheKey(lang: LangCode, core: string): string {
  return `${lang}|${core.toLowerCase()}`;
}

function phonemizeG2pSync(
  g2p: G2PInstance,
  core: string,
  lang: LangCode,
): { ipa: string; tokens: string[] } {
  const key = cacheKey(lang, core);
  const hit = wordCache.get(key);
  if (hit) return hit;
  try {
    const result = g2p.phonemize(core, { language: lang });
    const value = tokensToIpa(result.tokens);
    wordCache.set(key, value);
    return value;
  } catch {
    const empty = { ipa: '', tokens: [] as string[] };
    wordCache.set(key, empty);
    return empty;
  }
}

function phonemizeEspeakSync(
  ephone: EphoneModule,
  voice: string,
  core: string,
  lang: LangCode,
): { ipa: string; tokens: string[] } {
  const key = cacheKey(lang, core);
  const hit = wordCache.get(key);
  if (hit) return hit;
  try {
    ephone.setVoice(voice);
    // eSpeak often appends a sentence terminator.
    const raw = ephone.textToIpa(core).replace(/[.\s]+$/g, '').trim();
    const value = splitIpaString(raw);
    wordCache.set(key, value);
    return value;
  } catch {
    const empty = { ipa: '', tokens: [] as string[] };
    wordCache.set(key, empty);
    return empty;
  }
}

function phonemizeWordsWithBackend(
  text: string,
  lang: LangCode,
  backend:
    | { kind: 'g2p'; g2p: G2PInstance }
    | { kind: 'espeak'; ephone: EphoneModule; voice: string },
): IpaWord[] {
  const words = tokenizeWords(text);
  return words.map((w) => {
    const core = coreWord(w.token);
    if (!core) return { word: w.token, ipa: '', tokens: [] };
    const { ipa, tokens } =
      backend.kind === 'g2p'
        ? phonemizeG2pSync(backend.g2p, core, lang)
        : phonemizeEspeakSync(backend.ephone, backend.voice, core, lang);
    return { word: w.token, ipa, tokens };
  });
}

export async function phonemizeText(
  text: string,
  lang: LangCode,
): Promise<{ ipa: string; tokens: string[] } | null> {
  if (!supportsIpa(lang) || !text.trim()) return null;
  const backend = await loadBackend(lang);
  if (!backend) return null;
  try {
    if (backend.kind === 'g2p') {
      const result = backend.g2p.phonemize(text, { language: lang });
      return tokensToIpa(result.tokens);
    }
    backend.ephone.setVoice(backend.voice);
    const raw = backend.ephone.textToIpa(text).replace(/[.\s]+$/g, '').trim();
    return splitIpaString(raw);
  } catch {
    return null;
  }
}

/**
 * Word-aligned IPA for sync highlighting with TTS word indices.
 * Uses an in-memory word cache so revisiting a page / tab is instant.
 */
export async function phonemizeWords(
  text: string,
  lang: LangCode,
): Promise<IpaWord[] | null> {
  if (!supportsIpa(lang) || !text.trim()) return null;
  const backend = await loadBackend(lang);
  if (!backend) return null;
  return phonemizeWordsWithBackend(text, lang, backend);
}

/**
 * Phonemize many sentences; yields progress so the UI can paint early.
 * `onSentence` is called as each key finishes (order not guaranteed).
 */
export async function phonemizePage(
  items: Array<{ key: string; text: string }>,
  lang: LangCode,
  onSentence: (key: string, words: IpaWord[]) => void,
  signal?: { cancelled: boolean },
): Promise<void> {
  if (!supportsIpa(lang)) return;
  const backend = await loadBackend(lang);
  if (!backend || signal?.cancelled) return;

  const CHUNK = 4;
  for (let i = 0; i < items.length; i++) {
    if (signal?.cancelled) return;
    const { key, text } = items[i];
    if (!text.trim()) {
      onSentence(key, []);
    } else {
      onSentence(key, phonemizeWordsWithBackend(text, lang, backend));
    }
    if ((i + 1) % CHUNK === 0) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }
}

/** Unique phoneme symbols from word lists. */
export function collectSymbols(words: IpaWord[]): string[] {
  const set = new Set<string>();
  for (const w of words) {
    for (const t of w.tokens) {
      if (!t.trim()) continue;
      set.add(t);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'en'));
}
