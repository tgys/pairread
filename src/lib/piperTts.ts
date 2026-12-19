import { TtsSession } from '@mintplex-labs/piper-tts-web';
import { resolvePiperVoice, type PiperVoiceId } from './piperVoices';
import type { LangCode } from '../types';
import { trimWavSilence } from './wavUtil';
import {
  fractionForWordStart,
  tokenizeWords,
  wordEndFractions,
  wordIndexAtFraction,
} from './wordTiming';

export type PiperProgress = {
  phase: 'download' | 'synthesize';
  loaded: number;
  total: number;
  url?: string;
};

type QueueItem = {
  key: string;
  text: string;
  /** Seek into the full clip instead of re-synthesizing a sliced utterance. */
  startWordIndex?: number;
};

/** Serve WASM from Vite public/ — avoids broken cdnjs MIME/CORS. */
const LOCAL_WASM_PATHS = {
  onnxWasm: `${import.meta.env.BASE_URL}ort/`,
  piperData: `${import.meta.env.BASE_URL}piper/piper_phonemize.data`,
  piperWasm: `${import.meta.env.BASE_URL}piper/piper_phonemize.wasm`,
};

const HF_MARKER = '/diffusionstudio/piper-voices/resolve/main/';

let fetchPatched = false;
let ortPatched = false;
let currentAudio: HTMLAudioElement | null = null;
let currentUrl: string | null = null;
let currentResolve: (() => void) | null = null;
let currentRaf = 0;
let currentText: string | null = null;
let currentOnWord: ((wordIndex: number, wordCount: number) => void) | null =
  null;
let currentPlayGeneration = 0;
let softPaused = false;
let playGeneration = 0;

/** Keep recent Piper clips so pause/jump doesn't wait on ORT again. */
const synthCache = new Map<string, Blob>();
const SYNTH_CACHE_MAX = 48;

export type WordProgress = {
  key: string;
  text: string;
  wordIndex: number;
  wordCount: number;
};
/** Voice whose ONNX model is actually loaded (library voiceId string can lie). */
let loadedVoiceId: string | null = null;
/** Bumped whenever the active session is discarded so in-flight creates can't clobber state. */
let sessionEpoch = 0;
/** Serialize session create/switch — concurrent preload + Read races break the library singleton. */
let sessionChain: Promise<unknown> = Promise.resolve();
/** Serialize predict() so a mid-switch Russian infer can't overlap a new Portuguese session. */
let predictChain: Promise<unknown> = Promise.resolve();

type OrtWasmEnv = {
  env: {
    wasm: {
      numThreads: number;
      wasmPaths: string | { mjs?: string; wasm?: string };
    };
  };
};

/** Route HF model downloads through the Vite proxy (same-origin). */
function patchModelFetches(): void {
  if (fetchPatched || typeof window === 'undefined') return;
  fetchPatched = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const raw =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const idx = raw.indexOf(HF_MARKER);
    if (idx !== -1) {
      const path = raw.slice(idx + HF_MARKER.length);
      return original(`/piper-voices/${path}`, init);
    }
    return original(input, init);
  };
}

/**
 * Force single-threaded WASM. Multi-threaded ORT workers load
 * `/ort/*.mjs?import` and get ERR_BLOCKED_BY_RESPONSE under Vite + COEP.
 * Must patch the same `onnxruntime-web/wasm` module instance Piper imports.
 */
async function patchOrtForVite(): Promise<void> {
  if (ortPatched) return;
  const ortModule = await import('onnxruntime-web/wasm');
  const ort = ((ortModule as { default?: OrtWasmEnv }).default ??
    ortModule) as OrtWasmEnv;
  if (!ort?.env?.wasm) {
    throw new Error('onnxruntime-web/wasm loaded without env.wasm');
  }
  Object.defineProperty(ort.env.wasm, 'numThreads', {
    configurable: true,
    enumerable: true,
    get: () => 1,
    set: () => {
      /* ignore library attempts to enable pthread workers */
    },
  });
  ort.env.wasm.wasmPaths = LOCAL_WASM_PATHS.onnxWasm;
  ortPatched = true;
}

/** Call from a click handler so later async Audio.play() is allowed. */
export function unlockAudioPlayback(): void {
  if (typeof window === 'undefined') return;
  try {
    const silent = new Audio(
      'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA=',
    );
    silent.volume = 0;
    void silent.play().then(() => {
      silent.pause();
    }).catch(() => {
      /* autoplay may still fail later; Read click is the real gesture */
    });
  } catch {
    /* ignore */
  }
}

export function stopPiperPlayback(): void {
  playGeneration += 1;
  stopCurrentAudio();
}

function clearWordTrack(): void {
  if (currentRaf) {
    cancelAnimationFrame(currentRaf);
    currentRaf = 0;
  }
}

function stopCurrentAudio(): void {
  softPaused = false;
  clearWordTrack();
  const audio = currentAudio;
  const url = currentUrl;
  const resolve = currentResolve;
  currentAudio = null;
  currentUrl = null;
  currentResolve = null;
  currentText = null;
  currentOnWord = null;
  currentPlayGeneration = 0;
  if (!audio) {
    resolve?.();
    return;
  }
  audio.onended = null;
  audio.onerror = null;
  audio.pause();
  try {
    audio.src = '';
  } catch {
    /* ignore */
  }
  if (url) URL.revokeObjectURL(url);
  resolve?.();
}

/** Soft-pause current Piper clip without tearing down the queue. */
export function pausePiperPlayback(): boolean {
  const audio = currentAudio;
  if (!audio || audio.ended) return false;
  if (audio.paused && softPaused) return true;
  clearWordTrack();
  audio.pause();
  softPaused = true;
  return true;
}

/** Resume a soft-paused Piper clip instantly. */
export function resumePiperPlayback(): boolean {
  const audio = currentAudio;
  if (!audio || !softPaused || audio.ended) return false;
  softPaused = false;
  const generation = currentPlayGeneration;
  const text = currentText;
  const onWord = currentOnWord;
  void audio
    .play()
    .then(() => {
      if (
        softPaused ||
        currentAudio !== audio ||
        generation !== playGeneration ||
        !text ||
        !onWord
      ) {
        return;
      }
      startWordTracking(audio, generation, text, onWord, false);
    })
    .catch(() => {
      /* autoplay / interrupted */
    });
  return true;
}

/** Seek inside the loaded Piper clip to an estimated word. */
export function seekPiperPlayback(wordIndex: number): boolean {
  const audio = currentAudio;
  const text = currentText;
  if (!audio || !text) return false;
  const duration = audio.duration;
  if (!duration || !Number.isFinite(duration) || duration <= 0) return false;
  const words = tokenizeWords(text);
  if (!words.length) return false;
  const i = Math.min(Math.max(0, wordIndex), words.length - 1);
  audio.currentTime = fractionForWordStart(words, i) * duration;
  currentOnWord?.(i, words.length);
  return true;
}

export function getPiperPlaybackText(): string | null {
  return currentAudio && currentText ? currentText : null;
}

export function isPiperPlaybackSoftPaused(): boolean {
  return softPaused && Boolean(currentAudio);
}

function cacheKey(voiceId: PiperVoiceId, text: string): string {
  return `${voiceId}\0${text}`;
}

function rememberSynth(voiceId: PiperVoiceId, text: string, blob: Blob): void {
  const key = cacheKey(voiceId, text);
  if (synthCache.has(key)) synthCache.delete(key);
  synthCache.set(key, blob);
  while (synthCache.size > SYNTH_CACHE_MAX) {
    const oldest = synthCache.keys().next().value;
    if (oldest === undefined) break;
    synthCache.delete(oldest);
  }
}

function startWordTracking(
  audio: HTMLAudioElement,
  generation: number,
  text: string,
  onWord: (wordIndex: number, wordCount: number) => void,
  emitInitial: boolean,
): void {
  const words = tokenizeWords(text);
  if (!words.length) return;
  const ends = wordEndFractions(words);
  let lastWord = -1;
  const emit = (idx: number) => {
    if (idx === lastWord) return;
    lastWord = idx;
    onWord(idx, words.length);
  };
  if (emitInitial) {
    const duration = audio.duration;
    if (duration && Number.isFinite(duration) && duration > 0) {
      emit(wordIndexAtFraction(ends, audio.currentTime / duration));
    } else {
      emit(0);
    }
  }
  clearWordTrack();
  const tick = () => {
    if (
      softPaused ||
      generation !== playGeneration ||
      currentAudio !== audio
    ) {
      return;
    }
    const duration = audio.duration;
    if (duration && Number.isFinite(duration) && duration > 0) {
      emit(wordIndexAtFraction(ends, audio.currentTime / duration));
    }
    if (!audio.paused && !audio.ended) {
      currentRaf = requestAnimationFrame(tick);
    }
  };
  currentRaf = requestAnimationFrame(tick);
}

function clearBrokenSession(): void {
  sessionEpoch += 1;
  TtsSession._instance = null;
  loadedVoiceId = null;
}

/** Drop the current Piper model (e.g. after translation language changes). */
export function resetPiperSession(): void {
  stopPiperPlayback();
  clearBrokenSession();
  synthCache.clear();
}

async function playBlob(
  blob: Blob,
  rate: number,
  generation: number,
  wordTrack?: {
    text: string;
    onWord: (wordIndex: number, wordCount: number) => void;
    startWordIndex?: number;
  },
): Promise<void> {
  if (generation !== playGeneration) return;
  if (!blob.size) throw new Error('Piper produced empty audio');

  const trimmed = await trimWavSilence(blob);
  if (generation !== playGeneration) return;

  return new Promise((resolve, reject) => {
    if (generation !== playGeneration) {
      resolve();
      return;
    }

    stopCurrentAudio();

    const url = URL.createObjectURL(trimmed);
    const audio = new Audio(url);
    audio.playbackRate = Math.min(2, Math.max(0.5, rate));
    currentAudio = audio;
    currentUrl = url;
    currentResolve = resolve;
    currentText = wordTrack?.text ?? null;
    currentOnWord = wordTrack?.onWord ?? null;
    currentPlayGeneration = generation;
    softPaused = false;

    const finish = (fn: () => void) => {
      softPaused = false;
      clearWordTrack();
      if (currentAudio === audio) {
        currentAudio = null;
        currentUrl = null;
        currentResolve = null;
        currentText = null;
        currentOnWord = null;
        currentPlayGeneration = 0;
      }
      audio.onended = null;
      audio.onerror = null;
      URL.revokeObjectURL(url);
      fn();
    };

    const startWord = wordTrack?.startWordIndex ?? 0;
    if (wordTrack?.text && startWord > 0) {
      const words = tokenizeWords(wordTrack.text);
      const apply = () => {
        const duration = audio.duration;
        if (!duration || !Number.isFinite(duration) || duration <= 0) return;
        audio.currentTime = fractionForWordStart(words, startWord) * duration;
      };
      if (audio.readyState >= 1) apply();
      else audio.addEventListener('loadedmetadata', apply, { once: true });
    }

    audio.onended = () => finish(resolve);
    audio.onerror = () =>
      finish(() => reject(new Error('Audio playback failed')));

    void audio
      .play()
      .then(() => {
        if (
          generation === playGeneration &&
          currentAudio === audio &&
          wordTrack
        ) {
          startWordTracking(
            audio,
            generation,
            wordTrack.text,
            wordTrack.onWord,
            true,
          );
        }
      })
      .catch((err) => {
        if (softPaused || generation !== playGeneration || currentAudio !== audio) {
          return;
        }
        finish(() =>
          reject(err instanceof Error ? err : new Error(String(err))),
        );
      });
  });
}

function isSupersededMessage(message: string): boolean {
  return /superseded|wrong voice session/i.test(message);
}

/** Let React commit highlight/scroll before audio starts (ORT synth blocks the main thread). */
function yieldForPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

async function getSession(
  voiceId: PiperVoiceId,
  onProgress?: (p: PiperProgress) => void,
): Promise<TtsSession> {
  patchModelFetches();
  await patchOrtForVite();

  const run = async (): Promise<TtsSession> => {
    const existing = TtsSession._instance as TtsSession | null;
    if (existing && loadedVoiceId === voiceId) {
      return existing;
    }
    // piper-tts-web reuses the singleton and only rewrites voiceId — force a
    // real reload whenever the loaded ONNX model doesn't match.
    if (existing || loadedVoiceId !== null) {
      clearBrokenSession();
    }

    const epoch = sessionEpoch;
    try {
      const session = await TtsSession.create({
        voiceId: voiceId as never,
        wasmPaths: LOCAL_WASM_PATHS,
        progress: (progress) => {
          onProgress?.({
            phase: 'download',
            loaded: progress.loaded,
            total: progress.total,
            url: progress.url,
          });
        },
        logger: (msg) => {
          if (import.meta.env.DEV) console.debug('[piper]', msg);
        },
      });
      if (epoch !== sessionEpoch) {
        throw new Error('Voice session superseded');
      }
      // Library may have reused a singleton with a mismatched voiceId — don't trust it.
      if (session.voiceId !== voiceId) {
        clearBrokenSession();
        throw new Error('Piper reused the wrong voice session');
      }
      loadedVoiceId = voiceId;
      return session;
    } catch (err) {
      if (epoch === sessionEpoch) clearBrokenSession();
      throw err;
    }
  };

  const wait = sessionChain.then(run, run);
  sessionChain = wait.then(
    () => undefined,
    () => undefined,
  );
  return wait;
}

async function getSessionWithRetry(
  voiceId: PiperVoiceId,
  onProgress?: (p: PiperProgress) => void,
): Promise<TtsSession> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await getSession(voiceId, onProgress);
    } catch (e) {
      last = e;
      const message = e instanceof Error ? e.message : '';
      if (!isSupersededMessage(message) || attempt === 2) throw e;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

async function synthesize(
  text: string,
  voiceId: PiperVoiceId,
  onProgress?: (p: PiperProgress) => void,
): Promise<Blob> {
  const cached = synthCache.get(cacheKey(voiceId, text));
  if (cached) {
    onProgress?.({ phase: 'synthesize', loaded: 1, total: 1 });
    return cached;
  }

  const session = await getSessionWithRetry(voiceId, onProgress);
  const epoch = sessionEpoch;

  const run = async (): Promise<Blob> => {
    const hit = synthCache.get(cacheKey(voiceId, text));
    if (hit) {
      onProgress?.({ phase: 'synthesize', loaded: 1, total: 1 });
      return hit;
    }
    if (epoch !== sessionEpoch || loadedVoiceId !== voiceId) {
      throw new Error('Voice session superseded');
    }
    onProgress?.({ phase: 'synthesize', loaded: 0, total: 1 });
    const blob = await session.predict(text);
    if (epoch !== sessionEpoch || loadedVoiceId !== voiceId) {
      throw new Error('Voice session superseded');
    }
    onProgress?.({ phase: 'synthesize', loaded: 1, total: 1 });
    rememberSynth(voiceId, text, blob);
    return blob;
  };

  const wait = predictChain.then(run, run);
  predictChain = wait.then(
    () => undefined,
    () => undefined,
  );
  return wait;
}

export async function speakWithPiper(
  text: string,
  lang: LangCode,
  voiceId: string | null | undefined,
  rate = 1,
  onProgress?: (p: PiperProgress) => void,
): Promise<boolean> {
  const resolved = resolvePiperVoice(lang, voiceId);
  if (!resolved) return false;
  const trimmed = text.trim();
  if (!trimmed) return true;

  const generation = ++playGeneration;
  stopCurrentAudio();

  const blob = await synthesize(trimmed, resolved, onProgress);
  if (generation !== playGeneration) return true;
  await playBlob(blob, rate, generation);
  return true;
}

export async function speakPiperQueue(
  items: QueueItem[],
  lang: LangCode,
  voiceId: string | null | undefined,
  rate = 1,
  onItem: (key: string | null) => void,
  onDone: () => void,
  onProgress?: (p: PiperProgress) => void,
  onError?: (message: string) => void,
  onWord?: (progress: WordProgress) => void,
): Promise<void> {
  const resolved = resolvePiperVoice(lang, voiceId);
  if (!resolved) {
    onError?.('No Piper voice available for this language.');
    onItem(null);
    onDone();
    return;
  }

  if (!items.length) {
    onError?.('No translations ready to read yet.');
    onItem(null);
    onDone();
    return;
  }

  const generation = ++playGeneration;
  stopCurrentAudio();

  try {
    await getSessionWithRetry(resolved, onProgress);
    if (generation !== playGeneration) return;

    let skipped = 0;
    // Prefetch sentence 0; never start the next ORT synth until after highlight
    // has painted — otherwise WASM steals the main thread and the highlighter lags.
    let pending: Promise<Blob> | null = synthesize(
      items[0].text,
      resolved,
      onProgress,
    );

    for (let i = 0; i < items.length; i++) {
      if (generation !== playGeneration) return;
      try {
        const blob = await pending!;
        if (generation !== playGeneration) return;

        const item = items[i];
        onItem(item.key);
        await yieldForPaint();
        if (generation !== playGeneration) return;

        // Overlap next synth with playback only after paint (predict is serialized).
        const playing = playBlob(blob, rate, generation, {
          text: item.text,
          startWordIndex: item.startWordIndex ?? 0,
          onWord: (wordIndex, wordCount) => {
            if (generation !== playGeneration) return;
            onWord?.({
              key: item.key,
              text: item.text,
              wordIndex,
              wordCount,
            });
          },
        });
        pending =
          i + 1 < items.length
            ? synthesize(items[i + 1].text, resolved, onProgress)
            : null;
        // Soft-pause keeps this promise pending until the clip ends or hard-stop.
        await playing;
      } catch (e) {
        if (generation !== playGeneration) return;
        const message = e instanceof Error ? e.message : 'Piper TTS failed';
        if (isSupersededMessage(message)) {
          // Language/voice switched under us — finish quietly.
          return;
        }
        // One bad sentence (odd punctuation / phoneme OOB) shouldn't kill the page.
        skipped += 1;
        console.warn('[piper] skipping sentence', items[i].key, message);
        onError?.(
          skipped === 1
            ? 'Skipped a sentence Piper couldn’t speak — continuing…'
            : `Skipped ${skipped} sentences Piper couldn’t speak — continuing…`,
        );
        pending =
          i + 1 < items.length
            ? synthesize(items[i + 1].text, resolved, onProgress)
            : null;
      }
    }
  } catch (e) {
    if (generation === playGeneration) {
      const message = e instanceof Error ? e.message : 'Piper TTS failed';
      if (!isSupersededMessage(message)) {
        console.error('[piper]', e);
        onError?.(message);
      }
    }
  } finally {
    // Always settle the UI. Reader ignores stale onDone via its own generation.
    onItem(null);
    onDone();
  }
}

export async function preloadPiperVoice(
  lang: LangCode,
  voiceId: string | null | undefined,
  onProgress?: (p: PiperProgress) => void,
): Promise<PiperVoiceId | null> {
  const resolved = resolvePiperVoice(lang, voiceId);
  if (!resolved) return null;
  try {
    await getSessionWithRetry(resolved, onProgress);
    return resolved;
  } catch (e) {
    const message = e instanceof Error ? e.message : '';
    if (isSupersededMessage(message)) return null;
    throw e;
  }
}
