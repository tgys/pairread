import { PiperPlus } from 'piper-plus';
import type { LangCode } from '../types';
import { patchHfFetches } from './hfFetch';
import {
  getWavPlaybackText,
  isWavPlaybackSoftPaused,
  pauseWavPlayback,
  playWavBlob,
  resumeWavPlayback,
  seekWavPlayback,
  stopWavPlayback,
} from './wavUtil';

export type PlusProgress = {
  phase: 'download' | 'synthesize';
  loaded: number;
  total: number;
  message?: string;
};

type QueueItem = {
  key: string;
  text: string;
  startWordIndex?: number;
};

/**
 * piper-plus covers Japanese (and a few others) with real neural voices + OpenJTalk G2P.
 * Used when Piper/MMS/Silero have no browser-ready Japanese model.
 */
export const PLUS_MODEL_BY_LANG: Partial<Record<LangCode, string>> = {
  ja: 'tsukuyomi',
};

let session: PiperPlus | null = null;
let activeModel: string | null = null;
let playGeneration = 0;
let loadChain: Promise<unknown> = Promise.resolve();

export function hasPlusVoice(lang: LangCode): boolean {
  return Boolean(PLUS_MODEL_BY_LANG[lang]);
}

export function stopPlusPlayback(): void {
  playGeneration += 1;
  stopWavPlayback();
}

export function pausePlusPlayback(): boolean {
  return pauseWavPlayback();
}

export function resumePlusPlayback(): boolean {
  return resumeWavPlayback();
}

export function seekPlusPlayback(wordIndex: number): boolean {
  return seekWavPlayback(wordIndex);
}

export function getPlusPlaybackText(): string | null {
  return getWavPlaybackText();
}

export function isPlusPlaybackSoftPaused(): boolean {
  return isWavPlaybackSoftPaused();
}

async function getSession(
  lang: LangCode,
  onProgress?: (p: PlusProgress) => void,
): Promise<PiperPlus> {
  const model = PLUS_MODEL_BY_LANG[lang];
  if (!model) throw new Error(`No piper-plus model for ${lang}`);

  const run = async () => {
    patchHfFetches();
    if (session && activeModel === model) return session;

    session?.dispose();
    session = null;
    activeModel = null;

    const ort = await import('onnxruntime-web');
    // Match Pairread’s single-thread ORT setup (COEP + Vite).
    if (ort.env?.wasm) {
      Object.defineProperty(ort.env.wasm, 'numThreads', {
        configurable: true,
        enumerable: true,
        get: () => 1,
        set: () => {},
      });
      ort.env.wasm.wasmPaths = `${import.meta.env.BASE_URL}ort/`;
    }

    const next = await PiperPlus.initialize({
      model,
      ort,
      showModelNotice: false,
      wasmG2pUrl: `${import.meta.env.BASE_URL}piper-plus-wasm/piper_plus_wasm.js`,
      onProgress: (info) => {
        onProgress?.({
          phase: 'download',
          loaded: Math.round(info.progress * 100),
          total: 100,
          message: info.message,
        });
      },
    });
    session = next;
    activeModel = model;
    return next;
  };

  const wait = loadChain.then(run, run);
  loadChain = wait.then(
    () => undefined,
    () => undefined,
  );
  return wait;
}

export async function preloadPlusVoice(
  lang: LangCode,
  onProgress?: (p: PlusProgress) => void,
): Promise<boolean> {
  if (!hasPlusVoice(lang)) return false;
  try {
    await getSession(lang, onProgress);
    return true;
  } catch (e) {
    console.error('[plus-tts] preload failed', e);
    throw e;
  }
}

export type PlusWordProgress = {
  key: string;
  text: string;
  wordIndex: number;
  wordCount: number;
};

export async function speakPlusQueue(
  items: QueueItem[],
  lang: LangCode,
  rate = 1,
  onItem: (key: string | null) => void,
  onDone: () => void,
  onProgress?: (p: PlusProgress) => void,
  onError?: (message: string) => void,
  onWord?: (progress: PlusWordProgress) => void,
): Promise<void> {
  if (!hasPlusVoice(lang)) {
    onError?.('No neural model for this language.');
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
  const lengthScale = 1 / Math.min(2, Math.max(0.5, rate));

  try {
    const tts = await getSession(lang, onProgress);
    if (generation !== playGeneration) return;

    for (const item of items) {
      if (generation !== playGeneration) return;
      onProgress?.({ phase: 'synthesize', loaded: 0, total: 1 });
      const audio = await tts.synthesize(item.text, {
        language: lang === 'ja' ? 'ja' : undefined,
        lengthScale,
      });
      onProgress?.({ phase: 'synthesize', loaded: 1, total: 1 });
      if (generation !== playGeneration) return;
      const wav = new Blob([audio.toWav()], { type: 'audio/wav' });
      onItem(item.key);
      await new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      );
      if (generation !== playGeneration) return;
      await playWavBlob(wav, 1, () => generation !== playGeneration, {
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
    }
  } catch (e) {
    if (generation === playGeneration) {
      console.error('[plus-tts]', e);
      onError?.(e instanceof Error ? e.message : 'Neural TTS failed');
    }
  } finally {
    if (generation === playGeneration) {
      onItem(null);
      onDone();
    }
  }
}
