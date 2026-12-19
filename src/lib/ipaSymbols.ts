import type { LangCode } from '../types';
import { playIpaPhoneme, stopPhonemeAudio } from './ipaAudio';
import { stopSpeaking } from './tts';

export type IpaSymbolInfo = {
  symbol: string;
  name: string;
  tip: string;
  /** Short example word (orthography) to pronounce for audio. */
  example: string;
  /** Example language for TTS of `example`. */
  exampleLang: LangCode;
};

/**
 * Common IPA symbols with learner-friendly tips.
 * Unknown symbols fall back to a generic entry in `describeSymbol`.
 */
const CATALOG: Record<string, Omit<IpaSymbolInfo, 'symbol'>> = {
  // Vowels
  i: {
    name: 'Close front unrounded',
    tip: 'Like the vowel in English “see”.',
    example: 'see',
    exampleLang: 'en',
  },
  ɪ: {
    name: 'Near-close front unrounded',
    tip: 'Like the vowel in English “sit”.',
    example: 'sit',
    exampleLang: 'en',
  },
  e: {
    name: 'Close-mid front unrounded',
    tip: 'Like Spanish “é” in “café”, or French “été”.',
    example: 'café',
    exampleLang: 'es',
  },
  ɛ: {
    name: 'Open-mid front unrounded',
    tip: 'Like the vowel in English “bed”.',
    example: 'bed',
    exampleLang: 'en',
  },
  æ: {
    name: 'Near-open front unrounded',
    tip: 'Like the vowel in English “cat”.',
    example: 'cat',
    exampleLang: 'en',
  },
  a: {
    name: 'Open front unrounded',
    tip: 'Like Spanish “a” in “casa”.',
    example: 'casa',
    exampleLang: 'es',
  },
  ɑ: {
    name: 'Open back unrounded',
    tip: 'Like the vowel in English “father” (many accents).',
    example: 'father',
    exampleLang: 'en',
  },
  ɒ: {
    name: 'Open back rounded',
    tip: 'Like British English “lot”.',
    example: 'lot',
    exampleLang: 'en',
  },
  ɔ: {
    name: 'Open-mid back rounded',
    tip: 'Like the vowel in English “thought” (many accents).',
    example: 'thought',
    exampleLang: 'en',
  },
  o: {
    name: 'Close-mid back rounded',
    tip: 'Like Spanish “o” in “hola”.',
    example: 'hola',
    exampleLang: 'es',
  },
  ʊ: {
    name: 'Near-close back rounded',
    tip: 'Like the vowel in English “book”.',
    example: 'book',
    exampleLang: 'en',
  },
  u: {
    name: 'Close back rounded',
    tip: 'Like the vowel in English “food”.',
    example: 'food',
    exampleLang: 'en',
  },
  ə: {
    name: 'Schwa (mid central)',
    tip: 'The relaxed vowel in English “about” or “sofa”.',
    example: 'about',
    exampleLang: 'en',
  },
  ʌ: {
    name: 'Open-mid back unrounded',
    tip: 'Like the vowel in English “strut” / “cup”.',
    example: 'cup',
    exampleLang: 'en',
  },
  ɜ: {
    name: 'Open-mid central',
    tip: 'Like the vowel in British “bird” (without the r).',
    example: 'bird',
    exampleLang: 'en',
  },
  ɚ: {
    name: 'R-colored schwa',
    tip: 'Like the ending of American “butter”.',
    example: 'butter',
    exampleLang: 'en',
  },
  ɝ: {
    name: 'R-colored mid central',
    tip: 'Like American “bird” / “her”.',
    example: 'her',
    exampleLang: 'en',
  },
  y: {
    name: 'Close front rounded',
    tip: 'French “u” in “tu”, or German “ü”.',
    example: 'tu',
    exampleLang: 'fr',
  },
  ø: {
    name: 'Close-mid front rounded',
    tip: 'French “eu” in “peu”, or Swedish “ö”.',
    example: 'peu',
    exampleLang: 'fr',
  },
  œ: {
    name: 'Open-mid front rounded',
    tip: 'French “œur” / “neuf”.',
    example: 'neuf',
    exampleLang: 'fr',
  },
  ɐ: {
    name: 'Near-open central',
    tip: 'Like the ending vowel in German “besser”, or Portuguese “cama”.',
    example: 'cama',
    exampleLang: 'pt',
  },
  ɨ: {
    name: 'Close central unrounded',
    tip: 'Like Russian “ы”, or Portuguese unstressed “e”.',
    example: 'rosa',
    exampleLang: 'pt',
  },

  // Nasal vowels
  ɑ̃: {
    name: 'Nasal open back',
    tip: 'French “an” / “en” in “enfant”.',
    example: 'enfant',
    exampleLang: 'fr',
  },
  ɔ̃: {
    name: 'Nasal open-mid back',
    tip: 'French “on” in “bon”.',
    example: 'bon',
    exampleLang: 'fr',
  },
  ɛ̃: {
    name: 'Nasal open-mid front',
    tip: 'French “in” / “ain” in “vin”.',
    example: 'vin',
    exampleLang: 'fr',
  },
  œ̃: {
    name: 'Nasal open-mid front rounded',
    tip: 'French “un” (in accents that keep it).',
    example: 'un',
    exampleLang: 'fr',
  },
  ã: {
    name: 'Nasal open front',
    tip: 'Portuguese “ã” in “maçã”.',
    example: 'maçã',
    exampleLang: 'pt',
  },
  õ: {
    name: 'Nasal close-mid back',
    tip: 'Portuguese “õ” in “limões”.',
    example: 'bom',
    exampleLang: 'pt',
  },

  // Consonants
  p: {
    name: 'Voiceless bilabial stop',
    tip: 'Like “p” in “spin” (unaspirated) or “pan”.',
    example: 'pan',
    exampleLang: 'en',
  },
  b: {
    name: 'Voiced bilabial stop',
    tip: 'Like “b” in “bat”.',
    example: 'bat',
    exampleLang: 'en',
  },
  t: {
    name: 'Voiceless alveolar stop',
    tip: 'Like “t” in “stop” or “top”.',
    example: 'top',
    exampleLang: 'en',
  },
  d: {
    name: 'Voiced alveolar stop',
    tip: 'Like “d” in “dog”.',
    example: 'dog',
    exampleLang: 'en',
  },
  k: {
    name: 'Voiceless velar stop',
    tip: 'Like “k” in “skill” or “cat”.',
    example: 'cat',
    exampleLang: 'en',
  },
  g: {
    name: 'Voiced velar stop',
    tip: 'Like “g” in “go”.',
    example: 'go',
    exampleLang: 'en',
  },
  ɡ: {
    name: 'Voiced velar stop',
    tip: 'Like “g” in “go” (IPA script g).',
    example: 'go',
    exampleLang: 'en',
  },
  f: {
    name: 'Voiceless labiodental fricative',
    tip: 'Like “f” in “fan”.',
    example: 'fan',
    exampleLang: 'en',
  },
  v: {
    name: 'Voiced labiodental fricative',
    tip: 'Like “v” in “van”.',
    example: 'van',
    exampleLang: 'en',
  },
  θ: {
    name: 'Voiceless dental fricative',
    tip: 'Like “th” in English “think”.',
    example: 'think',
    exampleLang: 'en',
  },
  ð: {
    name: 'Voiced dental fricative',
    tip: 'Like “th” in English “this”.',
    example: 'this',
    exampleLang: 'en',
  },
  s: {
    name: 'Voiceless alveolar fricative',
    tip: 'Like “s” in “see”.',
    example: 'see',
    exampleLang: 'en',
  },
  z: {
    name: 'Voiced alveolar fricative',
    tip: 'Like “z” in “zoo”.',
    example: 'zoo',
    exampleLang: 'en',
  },
  ʃ: {
    name: 'Voiceless postalveolar fricative',
    tip: 'Like “sh” in “ship”.',
    example: 'ship',
    exampleLang: 'en',
  },
  ʒ: {
    name: 'Voiced postalveolar fricative',
    tip: 'Like “s” in “measure” or French “je”.',
    example: 'measure',
    exampleLang: 'en',
  },
  h: {
    name: 'Voiceless glottal fricative',
    tip: 'Like “h” in “hat”.',
    example: 'hat',
    exampleLang: 'en',
  },
  x: {
    name: 'Voiceless velar fricative',
    tip: 'Like Spanish “j” in “rojo”, or German “Bach”.',
    example: 'rojo',
    exampleLang: 'es',
  },
  ɣ: {
    name: 'Voiced velar fricative',
    tip: 'Spanish soft “g” between vowels, as in “amigo”.',
    example: 'amigo',
    exampleLang: 'es',
  },
  χ: {
    name: 'Voiceless uvular fricative',
    tip: 'Like a harsh “ch” farther back in the throat.',
    example: 'Bach',
    exampleLang: 'de',
  },
  ʁ: {
    name: 'Voiced uvular fricative / approximant',
    tip: 'French “r” in “rouge”.',
    example: 'rouge',
    exampleLang: 'fr',
  },
  r: {
    name: 'Alveolar trill',
    tip: 'Rolled “r”, as in Spanish “perro”.',
    example: 'perro',
    exampleLang: 'es',
  },
  rr: {
    name: 'Alveolar trill (geminate)',
    tip: 'Spanish double “rr”, as in “perro”.',
    example: 'perro',
    exampleLang: 'es',
  },
  ɾ: {
    name: 'Alveolar tap',
    tip: 'Single tap “r”, Spanish “pero”, or American “butter”.',
    example: 'pero',
    exampleLang: 'es',
  },
  l: {
    name: 'Alveolar lateral approximant',
    tip: 'Like “l” in “light”.',
    example: 'light',
    exampleLang: 'en',
  },
  ɫ: {
    name: 'Velarized (“dark”) L',
    tip: 'Like “l” in English “feel”.',
    example: 'feel',
    exampleLang: 'en',
  },
  j: {
    name: 'Palatal approximant',
    tip: 'Like “y” in “yes”.',
    example: 'yes',
    exampleLang: 'en',
  },
  w: {
    name: 'Labio-velar approximant',
    tip: 'Like “w” in “we”.',
    example: 'we',
    exampleLang: 'en',
  },
  ʍ: {
    name: 'Voiceless labio-velar',
    tip: 'Like “wh” in some accents of “which”.',
    example: 'which',
    exampleLang: 'en',
  },
  m: {
    name: 'Bilabial nasal',
    tip: 'Like “m” in “me”.',
    example: 'me',
    exampleLang: 'en',
  },
  n: {
    name: 'Alveolar nasal',
    tip: 'Like “n” in “no”.',
    example: 'no',
    exampleLang: 'en',
  },
  ŋ: {
    name: 'Velar nasal',
    tip: 'Like “ng” in “sing”.',
    example: 'sing',
    exampleLang: 'en',
  },
  ɲ: {
    name: 'Palatal nasal',
    tip: 'Spanish “ñ” in “año”, or French “gn” in “agneau”.',
    example: 'año',
    exampleLang: 'es',
  },
  ʝ: {
    name: 'Voiced palatal fricative',
    tip: 'Spanish “y” / “ll” in many accents (“yo”).',
    example: 'yo',
    exampleLang: 'es',
  },
  ʎ: {
    name: 'Palatal lateral',
    tip: 'Italian “gl” in “figlio”, or older Spanish “ll”.',
    example: 'llave',
    exampleLang: 'es',
  },
  tʃ: {
    name: 'Voiceless postalveolar affricate',
    tip: 'Like “ch” in “chip”.',
    example: 'chip',
    exampleLang: 'en',
  },
  dʒ: {
    name: 'Voiced postalveolar affricate',
    tip: 'Like “j” in “judge”.',
    example: 'judge',
    exampleLang: 'en',
  },
  ts: {
    name: 'Voiceless alveolar affricate',
    tip: 'Like “ts” in “cats”, or Italian “z” in “pizza”.',
    example: 'cats',
    exampleLang: 'en',
  },
  dz: {
    name: 'Voiced alveolar affricate',
    tip: 'Like “ds” in “ads”.',
    example: 'ads',
    exampleLang: 'en',
  },
  β: {
    name: 'Voiced bilabial fricative',
    tip: 'Spanish soft “b/v” between vowels (“haber”).',
    example: 'haber',
    exampleLang: 'es',
  },
  ð̞: {
    name: 'Dental approximant',
    tip: 'Spanish soft “d” between vowels (“nada”).',
    example: 'nada',
    exampleLang: 'es',
  },

  // Diphthongs (often emitted as two G2P tokens; merged for hover)
  aɪ: {
    name: 'Diphthong aɪ',
    tip: 'Like the vowel in English “my” / “light”.',
    example: 'light',
    exampleLang: 'en',
  },
  eɪ: {
    name: 'Diphthong eɪ',
    tip: 'Like the vowel in English “day” / “say”.',
    example: 'day',
    exampleLang: 'en',
  },
  ɔɪ: {
    name: 'Diphthong ɔɪ',
    tip: 'Like the vowel in English “boy” / “coin”.',
    example: 'boy',
    exampleLang: 'en',
  },
  aʊ: {
    name: 'Diphthong aʊ',
    tip: 'Like the vowel in English “now” / “house”.',
    example: 'now',
    exampleLang: 'en',
  },
  oʊ: {
    name: 'Diphthong oʊ',
    tip: 'Like the vowel in American English “go”.',
    example: 'go',
    exampleLang: 'en',
  },
  əʊ: {
    name: 'Diphthong əʊ',
    tip: 'Like the vowel in British English “go”.',
    example: 'go',
    exampleLang: 'en',
  },
  ɪə: {
    name: 'Diphthong ɪə',
    tip: 'Like British “near” / “here” (without a strong r).',
    example: 'near',
    exampleLang: 'en',
  },
  eə: {
    name: 'Diphthong eə',
    tip: 'Like British “hair” / “care” (without a strong r).',
    example: 'care',
    exampleLang: 'en',
  },
  ʊə: {
    name: 'Diphthong ʊə',
    tip: 'Like British “tour” / “pure” (without a strong r).',
    example: 'tour',
    exampleLang: 'en',
  },
  ɑɪ: {
    name: 'Diphthong ɑɪ',
    tip: 'Like a more open “my” / “I” in some accents.',
    example: 'my',
    exampleLang: 'en',
  },

  // Prosody / length
  ˈ: {
    name: 'Primary stress',
    tip: 'Marks the stressed syllable that follows.',
    example: 'photograph',
    exampleLang: 'en',
  },
  ˌ: {
    name: 'Secondary stress',
    tip: 'Weaker stress on the syllable that follows.',
    example: 'photograph',
    exampleLang: 'en',
  },
  ː: {
    name: 'Length mark',
    tip: 'The previous sound is held longer.',
    example: 'beat',
    exampleLang: 'en',
  },
  ˑ: {
    name: 'Half-long',
    tip: 'Slightly lengthened previous sound.',
    example: 'beat',
    exampleLang: 'en',
  },
};

export function describeSymbol(symbol: string): IpaSymbolInfo {
  const hit = CATALOG[symbol];
  if (hit) return { symbol, ...hit };

  // If a digraph somehow arrived unmerged, try known multi-char keys by prefix.
  if (symbol.length > 1) {
    for (const key of ['tʃ', 'dʒ', 'ts', 'dz', 'aɪ', 'eɪ', 'ɔɪ', 'aʊ', 'oʊ', 'əʊ', 'ɪə', 'eə', 'ʊə', 'ɑɪ', 'rr']) {
      if (symbol.startsWith(key) && CATALOG[key]) {
        return { symbol: key, ...CATALOG[key] };
      }
    }
  }

  return {
    symbol,
    name: 'IPA symbol',
    tip: 'A phoneme from the International Phonetic Alphabet used in this page’s pronunciations.',
    example: symbol,
    exampleLang: 'en',
  };
}

export function describeSymbols(symbols: string[]): IpaSymbolInfo[] {
  return symbols.map(describeSymbol);
}

/** Speak the IPA character itself (not the example word). */
export function playSymbolAudio(info: IpaSymbolInfo): void {
  stopSpeaking();
  stopPhonemeAudio();
  void playIpaPhoneme(info.symbol);
}
