import {
  fractionForWordStart,
  tokenizeWords,
  wordEndFractions,
  wordIndexAtFraction,
} from './wordTiming';

/** Drop leading/trailing near-silence so Piper clips don't feel padded/slow. */
export async function trimWavSilence(
  blob: Blob,
  threshold = 0.02,
  padMs = 40,
): Promise<Blob> {
  const buf = await blob.arrayBuffer();
  if (buf.byteLength < 44) return blob;
  const view = new DataView(buf);
  // Expect PCM16 mono WAV from Piper
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bits = view.getUint16(34, true);
  if (channels !== 1 || bits !== 16 || sampleRate < 8000) return blob;

  const dataSize = view.getUint32(40, true);
  const sampleCount = Math.floor(dataSize / 2);
  if (sampleCount < sampleRate / 10) return blob;

  let start = 0;
  while (start < sampleCount) {
    const s = view.getInt16(44 + start * 2, true) / 0x8000;
    if (Math.abs(s) >= threshold) break;
    start += 1;
  }
  let end = sampleCount - 1;
  while (end > start) {
    const s = view.getInt16(44 + end * 2, true) / 0x8000;
    if (Math.abs(s) >= threshold) break;
    end -= 1;
  }

  const pad = Math.floor((sampleRate * padMs) / 1000);
  start = Math.max(0, start - pad);
  end = Math.min(sampleCount - 1, end + pad);
  const kept = end - start + 1;
  if (kept >= sampleCount - pad) return blob;
  if (kept < sampleRate / 20) return blob;

  const samples = new Float32Array(kept);
  for (let i = 0; i < kept; i++) {
    samples[i] = view.getInt16(44 + (start + i) * 2, true) / 0x8000;
  }
  return floatToWavBlob(samples, sampleRate);
}

/** Encode mono float32 PCM as a WAV Blob for HTMLAudioElement playback. */
export function floatToWavBlob(
  samples: Float32Array,
  sampleRate: number,
): Blob {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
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
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

let currentAudio: HTMLAudioElement | null = null;
let currentUrl: string | null = null;
let currentResolve: (() => void) | null = null;
let currentRaf = 0;
let currentText: string | null = null;
let currentOnWord: ((wordIndex: number, wordCount: number) => void) | null =
  null;
let currentIsActive: (() => boolean) | null = null;
let softPaused = false;

function clearWordTrack(): void {
  if (currentRaf) {
    cancelAnimationFrame(currentRaf);
    currentRaf = 0;
  }
}

/** Immediately pause/clear any WAV started by {@link playWavBlob}. */
export function stopWavPlayback(): void {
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
  currentIsActive = null;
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

/** Soft-pause current clip; queue stays alive until hard stop or natural end. */
export function pauseWavPlayback(): boolean {
  const audio = currentAudio;
  if (!audio || audio.ended) return false;
  if (audio.paused && softPaused) return true;
  clearWordTrack();
  audio.pause();
  softPaused = true;
  return true;
}

/** Resume a soft-paused clip without re-synthesizing. */
export function resumeWavPlayback(): boolean {
  const audio = currentAudio;
  if (!audio || !softPaused || audio.ended) return false;
  softPaused = false;
  void audio
    .play()
    .then(() => {
      if (currentAudio === audio && currentText && currentOnWord && currentIsActive) {
        trackWords(audio, currentText, currentOnWord, currentIsActive, false);
      }
    })
    .catch(() => {
      /* autoplay / interrupted */
    });
  return true;
}

/** Seek within the loaded clip to an estimated word start. */
export function seekWavPlayback(wordIndex: number): boolean {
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

export function getWavPlaybackText(): string | null {
  return currentAudio && currentText ? currentText : null;
}

export function isWavPlaybackSoftPaused(): boolean {
  return softPaused && Boolean(currentAudio);
}

export type PlayWavOptions = {
  /** Spoken text for estimated word-level progress callbacks. */
  text?: string;
  onWord?: (wordIndex: number, wordCount: number) => void;
  /** Start playback at this word (0-based) instead of the beginning. */
  startWordIndex?: number;
};

function trackWords(
  audio: HTMLAudioElement,
  text: string,
  onWord: (wordIndex: number, wordCount: number) => void,
  isActive: () => boolean,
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
    if (!isActive() || softPaused) return;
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

function seekWhenReady(
  audio: HTMLAudioElement,
  text: string,
  startWordIndex: number,
): void {
  if (startWordIndex <= 0) return;
  const words = tokenizeWords(text);
  if (!words.length) return;
  const apply = () => {
    const duration = audio.duration;
    if (!duration || !Number.isFinite(duration) || duration <= 0) return;
    audio.currentTime =
      fractionForWordStart(words, startWordIndex) * duration;
  };
  if (audio.readyState >= 1) apply();
  else audio.addEventListener('loadedmetadata', apply, { once: true });
}

export function playWavBlob(
  blob: Blob,
  rate: number,
  shouldAbort: () => boolean,
  options?: PlayWavOptions,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (shouldAbort()) {
      resolve();
      return;
    }

    stopWavPlayback();

    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.playbackRate = Math.min(2, Math.max(0.5, rate));
    currentAudio = audio;
    currentUrl = url;
    currentResolve = resolve;
    currentText = options?.text ?? null;
    currentOnWord = options?.onWord ?? null;
    softPaused = false;

    const isActive = () =>
      currentAudio === audio && !shouldAbort() && !softPaused;
    currentIsActive = () => currentAudio === audio && !shouldAbort();

    const finish = (fn: () => void) => {
      softPaused = false;
      clearWordTrack();
      if (currentAudio === audio) {
        currentAudio = null;
        currentUrl = null;
        currentResolve = null;
        currentText = null;
        currentOnWord = null;
        currentIsActive = null;
      }
      audio.onended = null;
      audio.onerror = null;
      URL.revokeObjectURL(url);
      fn();
    };

    if (options?.text && (options.startWordIndex ?? 0) > 0) {
      seekWhenReady(audio, options.text, options.startWordIndex!);
    }

    audio.onended = () => finish(resolve);
    audio.onerror = () =>
      finish(() => reject(new Error('Audio playback failed')));

    void audio
      .play()
      .then(() => {
        if (options?.text && options.onWord && currentAudio === audio) {
          trackWords(audio, options.text, options.onWord, isActive, true);
        }
      })
      .catch((err) => {
        // Soft-pause can reject play(); ignore if we soft-paused or aborted.
        if (softPaused || shouldAbort() || currentAudio !== audio) {
          return;
        }
        finish(() =>
          reject(err instanceof Error ? err : new Error(String(err))),
        );
      });

    const poll = window.setInterval(() => {
      if (currentAudio !== audio) {
        window.clearInterval(poll);
        return;
      }
      if (shouldAbort()) {
        window.clearInterval(poll);
        stopWavPlayback();
      }
    }, 80);
  });
}
