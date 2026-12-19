import { PATH_MAP } from '@mintplex-labs/piper-tts-web';
import type { LangCode } from '../types';

export type PiperVoiceId = string;

export interface PiperVoiceOption {
  id: PiperVoiceId;
  /** Short label, e.g. "lessac · medium · en_US" */
  label: string;
  locale: string;
  name: string;
  quality: string;
}

/**
 * Default Piper voice per language.
 * Prefer x_low/low when available — first download is ~20–30MB vs ~60MB for medium.
 */
export const DEFAULT_PIPER_VOICE: Partial<Record<LangCode, PiperVoiceId>> = {
  en: 'en_US-danny-low',
  es: 'es_ES-carlfm-x_low',
  fr: 'fr_FR-siwis-low',
  de: 'de_DE-eva_k-x_low',
  it: 'it_IT-riccardo-x_low',
  // edresson-low OOMs phoneme IDs on common PT (São, ção, …); faber is reliable.
  pt: 'pt_BR-faber-medium',
  ru: 'ru_RU-irina-medium',
  zh: 'zh_CN-huayan-x_low',
  ar: 'ar_JO-kareem-low',
  pl: 'pl_PL-mls_6892-low',
  nl: 'nl_BE-nathalie-x_low',
  tr: 'tr_TR-fettah-medium',
  sv: 'sv_SE-nst-medium',
  el: 'el_GR-rapunzelina-low',
  // ja / ko: not shipped in the browser Piper package yet
};

/** Voices that crash Piper/ORT on normal text for their language. */
const BROKEN_PIPER_VOICES = new Set<string>(['pt_BR-edresson-low']);

function parseVoiceId(id: string): PiperVoiceOption | null {
  // e.g. en_US-lessac-medium, de_DE-thorsten_emotional-medium
  const m = id.match(/^([a-z]{2}_[A-Z]{2})-(.+)-(x_low|low|medium|high)$/);
  if (!m) return null;
  const [, locale, name, quality] = m;
  return {
    id,
    locale,
    name: name.replace(/_/g, ' '),
    quality,
    label: `${name.replace(/_/g, ' ')} · ${quality} · ${locale}`,
  };
}

const ALL_IDS = Object.keys(PATH_MAP);

/** Voices whose locale prefix matches the ISO language (e.g. en → en_US / en_GB). */
export function piperVoicesForLang(lang: LangCode): PiperVoiceOption[] {
  const prefix = `${lang}_`;
  return ALL_IDS.filter((id) => id.startsWith(prefix) && !BROKEN_PIPER_VOICES.has(id))
    .map(parseVoiceId)
    .filter((v): v is PiperVoiceOption => Boolean(v))
    .sort((a, b) => {
      // List faster/smaller models first so the picker defaults feel snappy.
      const q = qualityRank(a.quality) - qualityRank(b.quality);
      if (q !== 0) return q;
      return a.label.localeCompare(b.label);
    });
}

function qualityRank(q: string): number {
  switch (q) {
    case 'high':
      return 4;
    case 'medium':
      return 3;
    case 'low':
      return 2;
    case 'x_low':
      return 1;
    default:
      return 0;
  }
}

export function hasPiperVoices(lang: LangCode): boolean {
  return piperVoicesForLang(lang).length > 0;
}

export function resolvePiperVoice(
  lang: LangCode,
  preferred?: string | null,
): PiperVoiceId | null {
  const options = piperVoicesForLang(lang);
  if (!options.length) return null;
  if (preferred && options.some((v) => v.id === preferred)) return preferred;
  const fallback = DEFAULT_PIPER_VOICE[lang];
  if (fallback && options.some((v) => v.id === fallback)) return fallback;
  return options[0]?.id ?? null;
}
