import { env, pipeline, type TextToAudioPipeline } from '@huggingface/transformers';
import type { LangCode } from '../types';
import { hfRemoteHost, patchHfFetches } from './hfFetch';
import {
  floatToWavBlob,
  getWavPlaybackText,
  isWavPlaybackSoftPaused,
  pauseWavPlayback,
  playWavBlob,
  resumeWavPlayback,
  seekWavPlayback,
  stopWavPlayback,
} from './wavUtil';

export type MmsProgress = {
  phase: 'download' | 'synthesize';
  loaded: number;
  total: number;
};

/** Xenova ONNX MMS-TTS checkpoints (browser-ready). */
export const MMS_MODEL_BY_LANG: Partial<Record<LangCode, string>> = {
  ko: 'Xenova/mms-tts-kor',
};

type QueueItem = {
  key: string;
  text: string;
  startWordIndex?: number;
};

let synthesizer: TextToAudioPipeline | null = null;
let activeModel: string | null = null;
let playGeneration = 0;
let loadChain: Promise<unknown> = Promise.resolve();

export function hasMmsVoice(lang: LangCode): boolean {
  return Boolean(MMS_MODEL_BY_LANG[lang]);
}

export function stopMmsPlayback(): void {
  playGeneration += 1;
  stopWavPlayback();
}

export function pauseMmsPlayback(): boolean {
  return pauseWavPlayback();
}

export function resumeMmsPlayback(): boolean {
  return resumeWavPlayback();
}

export function seekMmsPlayback(wordIndex: number): boolean {
  return seekWavPlayback(wordIndex);
}

export function getMmsPlaybackText(): string | null {
  return getWavPlaybackText();
}

export function isMmsPlaybackSoftPaused(): boolean {
  return isWavPlaybackSoftPaused();
}

function configureEnv(): void {
  patchHfFetches();
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  env.remoteHost = hfRemoteHost();
  // Reuse the same single-thread ORT WASM we already serve under /ort/
  const wasm = env.backends?.onnx?.wasm;
  if (wasm) {
    wasm.numThreads = 1;
    wasm.wasmPaths = `${import.meta.env.BASE_URL}ort/`;
  }
}

async function getSynthesizer(
  lang: LangCode,
  onProgress?: (p: MmsProgress) => void,
): Promise<TextToAudioPipeline> {
  const model = MMS_MODEL_BY_LANG[lang];
  if (!model) throw new Error(`No MMS-TTS model for ${lang}`);

  const run = async () => {
    configureEnv();
    if (synthesizer && activeModel === model) return synthesizer;

    synthesizer = null;
    activeModel = null;
    onProgress?.({ phase: 'download', loaded: 0, total: 1 });

    const pipe = await pipeline('text-to-speech', model, {
      dtype: 'q8',
      progress_callback: (prog) => {
        if (
          prog &&
          typeof prog === 'object' &&
          'loaded' in prog &&
          'total' in prog &&
          typeof (prog as { loaded: unknown }).loaded === 'number' &&
          typeof (prog as { total: unknown }).total === 'number'
        ) {
          const { loaded, total } = prog as { loaded: number; total: number };
          if (total > 0) {
            onProgress?.({ phase: 'download', loaded, total });
          }
        }
      },
    });

    synthesizer = pipe;
    activeModel = model;
    onProgress?.({ phase: 'download', loaded: 1, total: 1 });
    return pipe;
  };

  const wait = loadChain.then(run, run);
  loadChain = wait.then(
    () => undefined,
    () => undefined,
  );
  return wait;
}

async function synthesizeBlob(
  text: string,
  lang: LangCode,
  onProgress?: (p: MmsProgress) => void,
): Promise<Blob> {
  const pipe = await getSynthesizer(lang, onProgress);
  onProgress?.({ phase: 'synthesize', loaded: 0, total: 1 });
  const out = await pipe(text, {});
  onProgress?.({ phase: 'synthesize', loaded: 1, total: 1 });
  // Newer transformers may return RawAudio with toBlob(); keep Float32 path too.
  if (
    out &&
    typeof out === 'object' &&
    'toBlob' in out &&
    typeof (out as { toBlob?: () => Blob }).toBlob === 'function'
  ) {
    return (out as { toBlob: () => Blob }).toBlob();
  }
  const audio = (out as { audio: Float32Array | ArrayLike<number> }).audio;
  const rate = (out as { sampling_rate: number }).sampling_rate;
  const samples =
    audio instanceof Float32Array
      ? audio
      : new Float32Array(audio as ArrayLike<number>);
  return floatToWavBlob(samples, rate);
}

export async function preloadMmsVoice(
  lang: LangCode,
  onProgress?: (p: MmsProgress) => void,
): Promise<boolean> {
  if (!hasMmsVoice(lang)) return false;
  await getSynthesizer(lang, onProgress);
  return true;
}

export type MmsWordProgress = {
  key: string;
  text: string;
  wordIndex: number;
  wordCount: number;
};

export async function speakMmsQueue(
  items: QueueItem[],
  lang: LangCode,
  rate = 1,
  onItem: (key: string | null) => void,
  onDone: () => void,
  onProgress?: (p: MmsProgress) => void,
  onError?: (message: string) => void,
  onWord?: (progress: MmsWordProgress) => void,
): Promise<void> {
  if (!hasMmsVoice(lang)) {
    onError?.('No MMS-TTS model for this language.');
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
  try {
    await getSynthesizer(lang, onProgress);
    if (generation !== playGeneration) return;

    let pending: Promise<Blob> | null = synthesizeBlob(
      items[0].text,
      lang,
      onProgress,
    );
    for (let i = 0; i < items.length; i++) {
      if (generation !== playGeneration) return;
      const blob = await pending!;
      if (generation !== playGeneration) return;
      pending =
        i + 1 < items.length
          ? synthesizeBlob(items[i + 1].text, lang, onProgress)
          : null;
      const item = items[i];
      onItem(item.key);
      await new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      );
      if (generation !== playGeneration) return;
      await playWavBlob(blob, rate, () => generation !== playGeneration, {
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
      console.error('[mms]', e);
      onError?.(e instanceof Error ? e.message : 'MMS-TTS failed');
    }
  } finally {
    if (generation === playGeneration) {
      onItem(null);
      onDone();
    }
  }
}
