export type WordSpan = {
  token: string;
  start: number;
  end: number;
  /** Index among non-whitespace words only. */
  index: number;
};

/** Split text into words with character offsets (whitespace kept out of the list). */
export function tokenizeWords(text: string): WordSpan[] {
  const out: WordSpan[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  let index = 0;
  while ((m = re.exec(text)) !== null) {
    out.push({
      token: m[0],
      start: m.index,
      end: m.index + m[0].length,
      index: index++,
    });
  }
  return out;
}

/**
 * Weight for timing: prefer letters/numbers so punctuation doesn't steal time.
 * Greek/Latin/etc. all count via \p{L}.
 */
function wordWeight(token: string): number {
  const core = token.replace(/[^\p{L}\p{N}]+/gu, '');
  return Math.max(1, core.length || token.length);
}

/** Cumulative end-fractions [0–1] for each word, for mapping audio progress → word. */
export function wordEndFractions(words: WordSpan[]): number[] {
  if (!words.length) return [];
  const weights = words.map((w) => wordWeight(w.token));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const ends: number[] = [];
  let acc = 0;
  for (const w of weights) {
    acc += w / total;
    ends.push(acc);
  }
  ends[ends.length - 1] = 1;
  return ends;
}

export function wordIndexAtFraction(ends: number[], fraction: number): number {
  if (!ends.length) return 0;
  const p = Math.min(1, Math.max(0, fraction));
  for (let i = 0; i < ends.length; i++) {
    if (p <= ends[i]) return i;
  }
  return ends.length - 1;
}

/** Start fractions [0–1] for each word (end of previous word). */
export function wordStartFractions(words: WordSpan[]): number[] {
  const ends = wordEndFractions(words);
  if (!ends.length) return [];
  const starts = [0];
  for (let i = 0; i < ends.length - 1; i++) starts.push(ends[i]);
  return starts;
}

/** Estimated audio position (0–1) where `wordIndex` begins. */
export function fractionForWordStart(
  words: WordSpan[],
  wordIndex: number,
): number {
  const starts = wordStartFractions(words);
  if (!starts.length) return 0;
  const i = Math.min(Math.max(0, wordIndex), starts.length - 1);
  return starts[i];
}

/**
 * Map a word index inside `spoken` onto the word index inside `full`
 * (Read often speaks a sentence-split part of the displayed translation).
 */
export function mapSpokenWordToFull(
  full: string,
  spoken: string,
  spokenWordIndex: number,
  /** Prefer matching spoken text at/after this character offset in `full`. */
  hintStart = 0,
): number | null {
  const fullWords = tokenizeWords(full);
  const spokenWords = tokenizeWords(spoken);
  if (
    spokenWordIndex < 0 ||
    spokenWordIndex >= spokenWords.length ||
    !fullWords.length
  ) {
    return null;
  }
  if (full === spoken) return spokenWordIndex;

  let from = full.indexOf(spoken, Math.max(0, hintStart));
  if (from < 0) from = full.indexOf(spoken);
  if (from < 0) {
    return Math.min(spokenWordIndex, fullWords.length - 1);
  }

  const target = from + spokenWords[spokenWordIndex].start;
  const hit = fullWords.findIndex(
    (w) => target >= w.start && target < w.end,
  );
  if (hit >= 0) return hit;
  const after = fullWords.findIndex((w) => w.start >= target);
  return after >= 0 ? after : fullWords.length - 1;
}

/** Slice `text` so speech starts at word `wordIndex` (0-based among \\S+ tokens). */
export function sliceTextFromWord(text: string, wordIndex: number): string {
  const words = tokenizeWords(text);
  if (!words.length) return text;
  const i = Math.min(Math.max(0, wordIndex), words.length - 1);
  return text.slice(words[i].start).trimStart();
}

/**
 * Locate a word (by index in `full`) inside sentence-split `parts` of that same text.
 * Parts must each appear as substrings of `full` in order (as from splitSentences).
 */
export function locateWordInParts(
  full: string,
  parts: string[],
  fullWordIndex: number,
): { partIndex: number; wordInPart: number } {
  const fullWords = tokenizeWords(full);
  if (!fullWords.length || !parts.length) {
    return { partIndex: 0, wordInPart: 0 };
  }
  const target =
    fullWords[Math.min(Math.max(0, fullWordIndex), fullWords.length - 1)];

  let searchFrom = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    let from = full.indexOf(part, searchFrom);
    if (from < 0) from = full.indexOf(part);
    if (from < 0) continue;
    const to = from + part.length;
    searchFrom = from + Math.max(1, part.length);
    if (target.start < from || target.start >= to) continue;

    const relative = target.start - from;
    const spokenWords = tokenizeWords(part);
    const wordInPart = spokenWords.findIndex(
      (w) => relative >= w.start && relative < w.end,
    );
    return {
      partIndex: i,
      wordInPart: wordInPart >= 0 ? wordInPart : 0,
    };
  }

  return { partIndex: 0, wordInPart: 0 };
}
