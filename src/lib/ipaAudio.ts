/**
 * Per-phoneme audio for IPA hover / Symbols tab.
 * Lazy-loads eSpeak NG (spellophone) and synthesizes the symbol itself —
 * not an example word.
 */

import { stopSpeaking } from './tts';

/** IPA glyph → eSpeak NG phoneme mnemonic (inside `[[…]]`). */
const IPA_TO_ESPEAK: Record<string, string> = {
  // Vowels
  i: 'i',
  ɪ: 'I',
  e: 'e',
  ɛ: 'E',
  æ: '{',
  a: 'a',
  ɑ: 'A',
  ɒ: 'Q',
  ɔ: 'O',
  o: 'o',
  ʊ: 'U',
  u: 'u',
  ə: '@',
  ʌ: 'V',
  ɜ: '3',
  ɚ: '3r',
  ɝ: '3r',
  y: 'y',
  ø: '2',
  œ: '9',
  ɐ: '6',
  ɨ: 'i',

  // Nasals
  ɑ̃: 'A~',
  ɔ̃: 'O~',
  ɛ̃: 'E~',
  œ̃: '9~',
  ã: 'a~',
  õ: 'o~',

  // Consonants
  p: 'p',
  b: 'b',
  t: 't',
  d: 'd',
  k: 'k',
  g: 'g',
  ɡ: 'g',
  f: 'f',
  v: 'v',
  θ: 'T',
  ð: 'D',
  s: 's',
  z: 'z',
  ʃ: 'S',
  ʒ: 'Z',
  h: 'h',
  x: 'x',
  ɣ: 'G',
  χ: 'X',
  ʁ: 'R',
  r: 'r',
  rr: 'r',
  ɾ: '*',
  l: 'l',
  ɫ: 'L',
  j: 'j',
  w: 'w',
  ʍ: 'W',
  m: 'm',
  n: 'n',
  ŋ: 'N',
  ɲ: 'J',
  ʝ: 'j',
  ʎ: 'L',
  tʃ: 'tS',
  dʒ: 'dZ',
  ts: 'ts',
  dz: 'dz',
  β: 'B',
  ð̞: 'D',

  // Diphthongs
  aɪ: 'aI',
  eɪ: 'eI',
  ɔɪ: 'OI',
  aʊ: 'aU',
  oʊ: 'oU',
  əʊ: '@U',
  ɪə: 'I@',
  eə: 'e@',
  ʊə: 'U@',
  ɑɪ: 'AI',

  // Prosody (length is applied as a long schwa-less hold via colon on a vowel;
  // bare marks have no audible phone — skipped)
  ˈ: '',
  ˌ: '',
  ː: '',
  ˑ: '',
};

type EspeakInstance = {
  synthesize: (
    text: string,
    options?: { phonemes?: boolean; endPause?: boolean },
  ) => {
    samples: Int16Array;
    sampleRate: number;
    duration: number;
  };
};

let espeakPromise: Promise<EspeakInstance | null> | null = null;
let currentAudio: HTMLAudioElement | null = null;
const wavCache = new Map<string, string>(); // symbol → object URL

async function loadEspeak(): Promise<EspeakInstance | null> {
  if (!espeakPromise) {
    espeakPromise = (async () => {
      try {
        const mod = await import('@spelling-creator/spellophone/browser');
        return (await mod.createEspeak({
          cdn: 'jsdelivr',
          languages: ['en'],
        })) as EspeakInstance;
      } catch (err) {
        console.warn('IPA phoneme audio failed to load', err);
        return null;
      }
    })();
  }
  return espeakPromise;
}

function ipaToEspeakMnemonic(symbol: string): string | null {
  const direct = IPA_TO_ESPEAK[symbol];
  if (direct !== undefined) return direct || null;

  // Unknown multi-char: try known prefixes, then char-by-char join
  if (symbol.length > 1) {
    const parts: string[] = [];
    for (const ch of symbol) {
      const m = IPA_TO_ESPEAK[ch];
      if (m) parts.push(m);
      else if (ch === 'ː') parts.push(':');
      else if (ch === 'ˈ') parts.push("'");
      else if (ch === 'ˌ') parts.push(',');
    }
    if (parts.length) return parts.join('');
  }
  return null;
}

function samplesToObjectUrl(samples: Int16Array, sampleRate: number): string {
  // Minimal WAV encoder (16-bit PCM mono)
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  let o = 44;
  for (let i = 0; i < samples.length; i++, o += 2) {
    view.setInt16(o, samples[i], true);
  }
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

export function stopPhonemeAudio(): void {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.src = '';
    currentAudio = null;
  }
}

export function isPhonemeAudioPlaying(): boolean {
  return Boolean(
    currentAudio && !currentAudio.paused && !currentAudio.ended,
  );
}

/** Speak a single IPA character / digraph (not an example word). */
export async function playIpaPhoneme(symbol: string): Promise<void> {
  stopSpeaking();
  stopPhonemeAudio();

  const mnemonic = ipaToEspeakMnemonic(symbol);
  if (!mnemonic) return;

  let url = wavCache.get(symbol);
  if (!url) {
    const espeak = await loadEspeak();
    if (!espeak) return;
    const result = espeak.synthesize(`[[${mnemonic}]]`, {
      phonemes: true,
      endPause: false,
    });
    if (!result.samples.length) return;
    url = samplesToObjectUrl(result.samples, result.sampleRate);
    wavCache.set(symbol, url);
  }

  const audio = new Audio(url);
  currentAudio = audio;
  try {
    await audio.play();
  } catch (err) {
    console.warn('IPA phoneme playback failed', err);
  }
}

/** Warm eSpeak so the first ▶ on a symbol isn't cold. */
export function preloadIpaAudio(): void {
  void loadEspeak();
}
