import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { IpaGuide } from './IpaGuide';
import { IpaSymbolPopover } from './IpaSymbolPopover';
import { TranslateProgress } from './TranslateProgress';
import { WordPopover } from './WordPopover';
import {
  isPhonemeAudioPlaying,
  preloadIpaAudio,
  stopPhonemeAudio,
} from '../lib/ipaAudio';
import {
  collectSymbols,
  phonemizePage,
  preloadG2P,
  supportsIpa,
  usesEspeakFallback,
  type IpaWord,
} from '../lib/ipa';
import { isRtl, langName, LANGUAGES } from '../lib/languages';
import { updateBookMeta } from '../lib/db';
import { buildPages, pageIndexForParagraph } from '../lib/pages';
import {
  loadCachedTranslations,
  pretranslateParagraphs,
  type TranslationMap,
} from '../lib/pretranslate';
import { splitSentences } from '../lib/sentences';
import { alignWords } from '../lib/translate';
import {
  hasPiperVoices,
  piperVoicesForLang,
  resolvePiperVoice,
} from '../lib/piperVoices';
import {
  getPiperPlaybackText,
  pausePiperPlayback,
  preloadPiperVoice,
  resetPiperSession,
  resumePiperPlayback,
  seekPiperPlayback,
  speakPiperQueue,
  speakWithPiper,
  stopPiperPlayback,
  unlockAudioPlayback,
  type PiperProgress,
  type WordProgress,
} from '../lib/piperTts';
import {
  locateWordInParts,
  mapSpokenWordToFull,
} from '../lib/wordTiming';
import {
  getMmsPlaybackText,
  hasMmsVoice,
  pauseMmsPlayback,
  preloadMmsVoice,
  resumeMmsPlayback,
  seekMmsPlayback,
  speakMmsQueue,
  stopMmsPlayback,
} from '../lib/mmsTts';
import {
  getPlusPlaybackText,
  hasPlusVoice,
  pausePlusPlayback,
  preloadPlusVoice,
  resumePlusPlayback,
  seekPlusPlayback,
  speakPlusQueue,
  stopPlusPlayback,
} from '../lib/plusTts';
import {
  isBrowserSpeaking,
  speakText,
  stopSpeaking,
} from '../lib/tts';
import type {
  AppSettings,
  BookContent,
  BookMeta,
  LangCode,
} from '../types';

interface Props {
  book: BookMeta;
  content: BookContent;
  settings: AppSettings;
  onSettingsChange: (s: AppSettings) => void;
  onBookChange: (b: BookMeta) => void;
  onBack: () => void;
}

export function Reader({
  book,
  content,
  settings,
  onSettingsChange,
  onBookChange,
  onBack,
}: Props) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pages = useMemo(
    () => buildPages(content.paragraphs),
    [content.paragraphs],
  );
  const [pageIndex, setPageIndex] = useState(() =>
    pageIndexForParagraph(pages, book.progressIndex),
  );
  const [translations, setTranslations] = useState<TranslationMap>({});
  /** `${source}|${target}|${pageIndex}` — must include langs so a switch can't reuse readiness. */
  const [readyPages, setReadyPages] = useState<Set<string>>(() => new Set());
  const readyPagesRef = useRef(readyPages);
  readyPagesRef.current = readyPages;

  const pageReadyKey = (page: number, source = book.sourceLang, target = book.targetLang) =>
    `${source}|${target}|${page}`;

  const [pageLoading, setPageLoading] = useState(true);
  const [pageTranslating, setPageTranslating] = useState(false);
  const [progress, setProgress] = useState({
    done: 0,
    total: 0,
    resumed: false,
  });
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const [active, setActive] = useState<{ p: number; s: number } | null>(null);
  const [expanded, setExpanded] = useState<{ p: number; s: number } | null>(
    null,
  );
  const [wordAlign, setWordAlign] = useState<
    Array<{ source: string; target: string }> | null
  >(null);
  const [alignLoading, setAlignLoading] = useState(false);
  const [speaking, setSpeaking] = useState<{
    p: number;
    s: number;
    side: 'source' | 'target';
  } | null>(null);
  const [audioReading, setAudioReading] = useState(false);
  const audioReadGen = useRef(0);
  /** True while a TTS queue is alive (including soft-paused mid-clip). */
  const audioSessionLiveRef = useRef(false);
  /** Full text of the queue item currently loaded in the audio element. */
  const activeClipTextRef = useRef('');
  /** Index into the page read queue to resume after Pause (0 = start). */
  const [audioResumeIndex, setAudioResumeIndex] = useState(0);
  /** Word index inside the current spoken queue item (for mid-sentence resume). */
  const [audioResumeSpokenWord, setAudioResumeSpokenWord] = useState(0);
  const spokenWordRef = useRef(0);
  const [audioKey, setAudioKey] = useState<string | null>(null);
  /** Word being spoken inside the current utterance (mapped into full translation). */
  const [audioWordIndex, setAudioWordIndex] = useState<number | null>(null);
  const [audioStatus, setAudioStatus] = useState<string | null>(null);
  const [popover, setPopover] = useState<{
    word: string;
    context: string;
    sourceLang: LangCode;
    targetLang: LangCode;
    x: number;
    y: number;
  } | null>(null);
  /** Reader panes: original / translation, plus IPA + symbol guide. */
  const [readerTab, setReaderTab] = useState<
    'original' | 'translation' | 'ipa' | 'symbols'
  >('original');
  /** Word-aligned IPA for the current page, keyed by `p:s`. */
  const [ipaByKey, setIpaByKey] = useState<Record<string, IpaWord[]>>({});
  const [ipaLoading, setIpaLoading] = useState(false);
  const [ipaError, setIpaError] = useState<string | null>(null);
  /** Page/lang scope last used for IPA, plus per-sentence source text. */
  const ipaScopeRef = useRef<string | null>(null);
  const ipaTextRef = useRef<Record<string, string>>({});
  const [ipaSymbolHover, setIpaSymbolHover] = useState<{
    symbol: string;
    x: number;
    y: number;
  } | null>(null);
  const ipaHoverCloseTimer = useRef<number | null>(null);
  const wordPressTimer = useRef<number | null>(null);
  const wordPressFired = useRef(false);
  const coarsePointer =
    typeof window !== 'undefined' &&
    window.matchMedia('(hover: none), (pointer: coarse)').matches;

  const usePiper = hasPiperVoices(book.targetLang);
  const useMms = !usePiper && hasMmsVoice(book.targetLang);
  const usePlus = !usePiper && !useMms && hasPlusVoice(book.targetLang);
  const piperVoices = useMemo(
    () => piperVoicesForLang(book.targetLang),
    [book.targetLang],
  );
  const selectedPiperVoice =
    settings.piperVoiceByLang[book.targetLang] ??
    resolvePiperVoice(book.targetLang, null);
  const canReadAloud = usePiper || useMms || usePlus;
  const fallbackEngineLabel = useMms
    ? 'MMS-TTS (Meta)'
    : usePlus
      ? 'Neural TTS'
      : null;

  /**
   * IPA always follows the translation (target language), not the book text.
   * G2P must support the target lang — we never phonemize the original instead.
   */
  const ipaLang: LangCode = book.targetLang;
  const ipaFromTarget = true;
  const ipaSupported = supportsIpa(ipaLang);

  const currentPage = pages[pageIndex] ?? null;
  const pageLabel =
    pages.length > 0
      ? `Page ${pageIndex + 1} of ${pages.length}`
      : undefined;
  const pageIpaSymbols = useMemo(
    () => collectSymbols(Object.values(ipaByKey).flat()),
    [ipaByKey],
  );
  const showBilingual =
    readerTab === 'original' || readerTab === 'translation';
  const paneLayout =
    showBilingual && settings.layout === 'side' ? 'side' : 'stacked';

  useEffect(() => {
    return () => {
      stopPiperPlayback();
      stopMmsPlayback();
      stopPlusPlayback();
      stopSpeaking();
      stopPhonemeAudio();
    };
  }, []);

  // Reset when book / languages change (not on reading progress)
  useEffect(() => {
    audioReadGen.current += 1;
    stopPiperPlayback();
    stopMmsPlayback();
    stopPlusPlayback();
    stopSpeaking();
    resetPiperSession();
    setAudioReading(false);
    setAudioResumeIndex(0);
    setAudioResumeSpokenWord(0);
    spokenWordRef.current = 0;
    setAudioKey(null);
    setAudioWordIndex(null);
    setSpeaking(null);
    setAudioStatus(null);
    setTranslations({});
    setIpaByKey({});
    setIpaError(null);
    ipaScopeRef.current = null;
    ipaTextRef.current = {};
    setIpaSymbolHover(null);
    // Clear sync so the translate effect (below) doesn't skip via stale readiness
    // from the previous language on this same commit.
    readyPagesRef.current = new Set();
    setReadyPages(new Set());
    setPageIndex(pageIndexForParagraph(pages, book.progressIndex));
    setPrepareError(null);
    setPageLoading(true);
    setPageTranslating(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only remount book/lang
  }, [book.id, book.sourceLang, book.targetLang, pages]);

  const mergeTranslations = useCallback((chunk: TranslationMap) => {
    setTranslations((prev) => ({ ...prev, ...chunk }));
  }, []);

  // Warm neural voice in the background so Read isn't stuck on first-click load
  useEffect(() => {
    if (pageLoading) return;
    let cancelled = false;
    const clearWarm = () => {
      if (!cancelled) {
        setAudioStatus((prev) =>
          prev?.startsWith('Warming') ? null : prev,
        );
      }
    };

    if (usePiper) {
      const voicePref = settings.piperVoiceByLang[book.targetLang];
      void preloadPiperVoice(book.targetLang, voicePref, (prog) => {
        if (cancelled) return;
        if (prog.phase === 'download' && prog.total > 0) {
          setAudioStatus(
            `Warming Piper ${Math.round((prog.loaded / prog.total) * 100)}%`,
          );
        }
      })
        .then(clearWarm)
        .catch(() => {});
    } else if (useMms) {
      void preloadMmsVoice(book.targetLang, (prog) => {
        if (cancelled) return;
        if (prog.phase === 'download' && prog.total > 0) {
          setAudioStatus(
            `Warming MMS-TTS ${Math.round((prog.loaded / prog.total) * 100)}%`,
          );
        }
      })
        .then(clearWarm)
        .catch(() => {});
    } else if (usePlus) {
      void preloadPlusVoice(book.targetLang, (prog) => {
        if (cancelled) return;
        if (prog.phase === 'download' && prog.total > 0) {
          setAudioStatus(
            `Warming voice ${Math.min(100, Math.round((prog.loaded / prog.total) * 100))}%${
              prog.message ? ` — ${prog.message}` : ''
            }`,
          );
        }
      })
        .then(clearWarm)
        .catch((e) => {
          if (cancelled) return;
          setAudioStatus(
            e instanceof Error
              ? `Voice failed: ${e.message}`
              : 'Voice failed to load',
          );
        });
    }

    return () => {
      cancelled = true;
    };
  }, [
    pageLoading,
    book.targetLang,
    settings.piperVoiceByLang,
    usePiper,
    useMms,
    usePlus,
  ]);

  // Translate the current page; show reader as soon as cache (or first batch) is ready
  useEffect(() => {
    if (!currentPage) {
      setPageLoading(false);
      setPageTranslating(false);
      return;
    }

    const readyKey = pageReadyKey(pageIndex);
    if (readyPagesRef.current.has(readyKey)) {
      setPageLoading(false);
      setPageTranslating(false);
      return;
    }

    const ac = new AbortController();
    setPageLoading(true);
    setPageTranslating(false);
    setPrepareError(null);
    setProgress({ done: 0, total: 0, resumed: false });

    void (async () => {
      try {
        const cached = await loadCachedTranslations(
          currentPage.paragraphs,
          book.sourceLang,
          book.targetLang,
        );
        if (ac.signal.aborted) return;

        if (Object.keys(cached.map).length) mergeTranslations(cached.map);
        setProgress({
          done: cached.total - cached.pending,
          total: cached.total,
          resumed: cached.pending > 0 && cached.pending < cached.total,
        });

        // Open the page immediately when anything is cached, or the page is empty.
        if (cached.pending === 0 || cached.pending < cached.total) {
          setPageLoading(false);
        }

        if (cached.pending === 0) {
          setReadyPages((prev) => new Set(prev).add(readyKey));
          setPageTranslating(false);
          const updated = await updateBookMeta(book.id, {
            progressIndex: currentPage.start,
          });
          if (updated) onBookChange(updated);
          return;
        }

        setPageTranslating(true);
        await pretranslateParagraphs(
          currentPage.paragraphs,
          book.sourceLang,
          book.targetLang,
          (done, total, resumed) => {
            if (!ac.signal.aborted) {
              setProgress({ done, total, resumed });
              setPageLoading(false);
            }
          },
          ac.signal,
          (chunk) => {
            if (!ac.signal.aborted) {
              mergeTranslations(chunk);
              setPageLoading(false);
            }
          },
        );
        if (ac.signal.aborted) return;
        setReadyPages((prev) => new Set(prev).add(readyKey));
        setPageTranslating(false);
        setPageLoading(false);
        const updated = await updateBookMeta(book.id, {
          progressIndex: currentPage.start,
        });
        if (updated) onBookChange(updated);
      } catch (e) {
        if (ac.signal.aborted) return;
        if (e instanceof DOMException && e.name === 'AbortError') return;
        setPrepareError(
          e instanceof Error ? e.message : 'Translation failed.',
        );
        setPageLoading(false);
        setPageTranslating(false);
      }
    })();

    return () => ac.abort();
  }, [
    currentPage,
    pageIndex,
    book.id,
    book.sourceLang,
    book.targetLang,
    mergeTranslations,
    onBookChange,
  ]);

  // Warm G2P / phoneme audio so IPA tab + hover ▶ aren't cold.
  useEffect(() => {
    if (ipaSupported) {
      preloadG2P(ipaLang);
      preloadIpaAudio();
    }
  }, [ipaSupported, ipaLang]);

  // Prefetch IPA in the background once the page has text — don't wait for the tab.
  // Only (re)phonemize sentences whose source text changed; word cache keeps it fast.
  useEffect(() => {
    if (pageLoading || !currentPage) return;

    const pageScope = `${ipaLang}|${pageIndex}|${book.sourceLang}|${book.targetLang}|${ipaFromTarget ? 't' : 's'}`;

    if (!ipaSupported) {
      ipaScopeRef.current = null;
      ipaTextRef.current = {};
      setIpaByKey({});
      setIpaError(
        `IPA isn’t available yet for ${langName(ipaLang)}.`,
      );
      setIpaLoading(false);
      return;
    }

    const allItems: Array<{ key: string; text: string }> = [];
    for (const para of currentPage.paragraphs) {
      for (let sIdx = 0; sIdx < para.sentences.length; sIdx++) {
        const k = `${para.index}:${sIdx}`;
        const tr = translations[k];
        // Always phonemize the translation — never the original book sentence.
        allItems.push({ key: k, text: tr?.trim() ? tr : '' });
      }
    }

    // Wait until translations exist (or the page translate pass finishes).
    if (!allItems.some((i) => i.text.trim())) {
      if (pageTranslating) return;
      setIpaLoading(false);
      return;
    }

    const scopeChanged = ipaScopeRef.current !== pageScope;
    if (scopeChanged) {
      ipaScopeRef.current = pageScope;
      ipaTextRef.current = {};
      setIpaByKey({});
    }

    const dirty = allItems.filter(
      (item) => ipaTextRef.current[item.key] !== item.text,
    );
    if (!dirty.length) {
      setIpaLoading(false);
      return;
    }

    let cancelled = false;
    const signal = { cancelled: false };
    setIpaLoading(true);
    setIpaError(null);

    void (async () => {
      try {
        await phonemizePage(
          dirty,
          ipaLang,
          (key, words) => {
            if (cancelled) return;
            const item = dirty.find((d) => d.key === key);
            if (item) ipaTextRef.current[key] = item.text;
            setIpaByKey((prev) => ({ ...prev, [key]: words }));
          },
          signal,
        );
        if (cancelled) return;
        setIpaLoading(false);
      } catch (e) {
        if (cancelled) return;
        setIpaError(
          e instanceof Error ? e.message : 'Could not build IPA pronunciations.',
        );
        setIpaLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      signal.cancelled = true;
    };
  }, [
    pageLoading,
    pageTranslating,
    currentPage,
    pageIndex,
    translations,
    ipaLang,
    ipaFromTarget,
    ipaSupported,
    book.sourceLang,
    book.targetLang,
  ]);

  // Prefetch next page in the background
  useEffect(() => {
    if (pageLoading) return;
    const nextIndex = pageIndex + 1;
    const next = pages[nextIndex];
    const nextKey = pageReadyKey(nextIndex);
    if (!next || readyPagesRef.current.has(nextKey)) return;

    const ac = new AbortController();
    void (async () => {
      try {
        const cached = await loadCachedTranslations(
          next.paragraphs,
          book.sourceLang,
          book.targetLang,
        );
        if (ac.signal.aborted) return;
        if (cached.pending === 0) {
          mergeTranslations(cached.map);
          setReadyPages((prev) => new Set(prev).add(nextKey));
          return;
        }
        const map = await pretranslateParagraphs(
          next.paragraphs,
          book.sourceLang,
          book.targetLang,
          () => {},
          ac.signal,
        );
        if (ac.signal.aborted) return;
        mergeTranslations(map);
        setReadyPages((prev) => new Set(prev).add(nextKey));
      } catch {
        /* prefetch is best-effort */
      }
    })();

    return () => ac.abort();
  }, [
    pageLoading,
    pageIndex,
    pages,
    book.sourceLang,
    book.targetLang,
    mergeTranslations,
  ]);

  useEffect(() => {
    if (pageLoading) return;
    scrollerRef.current?.scrollTo({ top: 0 });
  }, [pageIndex, pageLoading]);

  const bookmarks = useMemo(
    () => new Set(book.bookmarkIndexes),
    [book.bookmarkIndexes],
  );

  async function toggleBookmark(pIndex: number) {
    const next = bookmarks.has(pIndex)
      ? book.bookmarkIndexes.filter((i) => i !== pIndex)
      : [...book.bookmarkIndexes, pIndex].sort((a, b) => a - b);
    const updated = await updateBookMeta(book.id, { bookmarkIndexes: next });
    if (updated) onBookChange(updated);
  }

  async function openAlignment(p: number, s: number, source: string) {
    const k = `${p}:${s}`;
    const translation = translations[k];
    if (!translation) return;
    if (expanded?.p === p && expanded?.s === s) {
      setExpanded(null);
      setWordAlign(null);
      return;
    }
    setExpanded({ p, s });
    setAlignLoading(true);
    setWordAlign(null);
    try {
      const pairs = await alignWords(
        source,
        translation,
        book.sourceLang,
        book.targetLang,
      );
      setWordAlign(pairs);
    } catch {
      setWordAlign(null);
    } finally {
      setAlignLoading(false);
    }
  }

  function playSentence(
    p: number,
    s: number,
    text: string,
    side: 'source' | 'target',
    lang: LangCode,
  ) {
    if (audioReading) stopAudioReader({ resetResume: true });
    if (speaking?.p === p && speaking?.s === s && speaking.side === side) {
      stopPiperPlayback();
      stopSpeaking();
      setSpeaking(null);
      return;
    }
    unlockAudioPlayback();
    setSpeaking({ p, s, side });
    setAudioStatus(null);

    if (side === 'target' && hasPiperVoices(lang)) {
      void speakWithPiper(
        text,
        lang,
        settings.piperVoiceByLang[lang],
        settings.ttsRate,
        (prog: PiperProgress) => {
          if (prog.phase === 'download' && prog.total > 0) {
            setAudioStatus(
              `Downloading voice ${Math.round((prog.loaded / prog.total) * 100)}%`,
            );
          } else {
            setAudioStatus(null);
          }
        },
      )
        .then((ok) => {
          if (!ok) {
            speakText(text, lang, settings.ttsRate, () => setSpeaking(null));
          } else {
            setSpeaking(null);
          }
        })
        .catch(() => {
          speakText(text, lang, settings.ttsRate, () => setSpeaking(null));
        });
      return;
    }

    speakText(text, lang, settings.ttsRate, () => setSpeaking(null));
  }

  function pauseEnginePlayback(): boolean {
    if (usePiper) return pausePiperPlayback();
    if (useMms) return pauseMmsPlayback();
    if (usePlus) return pausePlusPlayback();
    return false;
  }

  function resumeEnginePlayback(): boolean {
    if (usePiper) return resumePiperPlayback();
    if (useMms) return resumeMmsPlayback();
    if (usePlus) return resumePlusPlayback();
    return false;
  }

  function seekEnginePlayback(wordIndex: number): boolean {
    if (usePiper) return seekPiperPlayback(wordIndex);
    if (useMms) return seekMmsPlayback(wordIndex);
    if (usePlus) return seekPlusPlayback(wordIndex);
    return false;
  }

  function getEnginePlaybackText(): string | null {
    if (usePiper) return getPiperPlaybackText();
    if (useMms) return getMmsPlaybackText();
    if (usePlus) return getPlusPlaybackText();
    return null;
  }

  /** Soft-pause: keep the synthesized clip so Resume is instant. */
  function pauseAudioReader(): boolean {
    if (!audioReading) return false;
    stopPhonemeAudio();
    setAudioResumeSpokenWord(spokenWordRef.current);
    const ok = pauseEnginePlayback();
    if (!ok) {
      stopAudioReader();
      return false;
    }
    setAudioReading(false);
    setAudioStatus(null);
    return true;
  }

  /** Pause page Read, one-off sentence TTS, browser speech, and IPA phonemes. */
  function pauseEverything(): boolean {
    let paused = false;
    if (isPhonemeAudioPlaying()) {
      stopPhonemeAudio();
      paused = true;
    }
    if (audioReading) {
      pauseAudioReader();
      paused = true;
    } else if (speaking) {
      // One-off sentence ▶ — hard-stop (no soft-pause session).
      stopPiperPlayback();
      stopMmsPlayback();
      stopPlusPlayback();
      stopSpeaking();
      setSpeaking(null);
      paused = true;
    } else if (isBrowserSpeaking()) {
      stopSpeaking();
      paused = true;
    }
    return paused;
  }

  function stopAudioReader(opts?: { resetResume?: boolean }) {
    audioReadGen.current += 1;
    audioSessionLiveRef.current = false;
    activeClipTextRef.current = '';
    stopPiperPlayback();
    stopMmsPlayback();
    stopPlusPlayback();
    stopSpeaking();
    setAudioReading(false);
    setAudioStatus(null);
    if (opts?.resetResume) {
      setAudioResumeIndex(0);
      setAudioResumeSpokenWord(0);
      spokenWordRef.current = 0;
      setAudioKey(null);
      setAudioWordIndex(null);
      setSpeaking(null);
    } else {
      // Legacy hard-pause path: freeze spoken-word for a cold resume.
      setAudioResumeSpokenWord(spokenWordRef.current);
    }
  }

  type ReadItem = { key: string; text: string };

  function buildReadItems(): ReadItem[] {
    if (!currentPage) return [];
    return currentPage.paragraphs.flatMap((para) =>
      para.sentences.flatMap((_, sIdx) => {
        const key = `${para.index}:${sIdx}`;
        const text = translations[key]?.trim();
        if (!text || text.startsWith('⚠')) return [];
        const parts = splitSentences(text);
        return (parts.length ? parts : [text]).map((part) => ({
          key,
          text: part,
        }));
      }),
    );
  }

  function queuePosForWord(
    items: ReadItem[],
    key: string,
    fullWordIndex: number,
  ): { queueIndex: number; spokenWordIndex: number } {
    const full = translations[key]?.trim() ?? '';
    const partTexts = items.filter((i) => i.key === key).map((i) => i.text);
    const { partIndex, wordInPart } = locateWordInParts(
      full,
      partTexts,
      fullWordIndex,
    );
    let seen = 0;
    for (let i = 0; i < items.length; i++) {
      if (items[i].key !== key) continue;
      if (seen === partIndex) {
        return { queueIndex: i, spokenWordIndex: wordInPart };
      }
      seen += 1;
    }
    return { queueIndex: 0, spokenWordIndex: 0 };
  }

  async function changeBookLanguages(
    nextSource: LangCode,
    nextTarget: LangCode,
  ) {
    let sourceLang = nextSource;
    let targetLang = nextTarget;
    if (sourceLang === targetLang) {
      // Keep a valid pair: flipping one into the other swaps them.
      if (nextSource !== book.sourceLang) targetLang = book.sourceLang;
      else sourceLang = book.targetLang;
    }
    if (
      sourceLang === book.sourceLang &&
      targetLang === book.targetLang
    ) {
      return;
    }

    stopAudioReader({ resetResume: true });
    resetPiperSession();
    setPopover(null);
    setActive(null);
    setExpanded(null);
    setWordAlign(null);

    const updated = await updateBookMeta(book.id, { sourceLang, targetLang });
    if (updated) onBookChange(updated);
  }

  function startAudioReader(opts?: {
    queueIndex?: number;
    spokenWordIndex?: number;
  }) {
    if (!currentPage) return;
    const jumping = opts?.queueIndex !== undefined;

    // Plain Pause toggle (not a word/line jump).
    if (audioReading && !jumping) {
      pauseAudioReader();
      return;
    }

    // Instant Resume: same clip is still loaded from a soft pause.
    if (!audioReading && !jumping && audioSessionLiveRef.current) {
      unlockAudioPlayback();
      if (resumeEnginePlayback()) {
        setAudioReading(true);
        setAudioStatus(null);
        return;
      }
      // Clip was lost — fall through to a cold resume from saved word.
    }

    // Re-split translations: APIs often return several Greek/etc. sentences in one
    // cell, which made one long clip while the highlighter stayed put.
    const items = buildReadItems();

    if (!items.length) {
      setAudioStatus(
        pageTranslating
          ? 'Still translating this page… try Read again in a moment'
          : 'No translations ready to read on this page',
      );
      return;
    }

    let baseIndex: number;
    let startSpokenWord: number;
    if (jumping) {
      baseIndex = Math.min(
        Math.max(0, opts!.queueIndex!),
        Math.max(0, items.length - 1),
      );
      startSpokenWord = Math.max(0, opts!.spokenWordIndex ?? 0);
    } else {
      baseIndex =
        audioKey && audioResumeIndex >= 0 && audioResumeIndex < items.length
          ? audioResumeIndex
          : 0;
      if (baseIndex === 0 && audioResumeIndex !== 0) setAudioResumeIndex(0);
      startSpokenWord =
        baseIndex === audioResumeIndex
          ? Math.max(0, audioResumeSpokenWord)
          : 0;
    }

    const targetText = items[baseIndex]?.text ?? '';

    // Jump/resume inside the clip already loaded — seek, don't re-synthesize.
    if (
      audioSessionLiveRef.current &&
      targetText &&
      (getEnginePlaybackText() === targetText ||
        activeClipTextRef.current === targetText)
    ) {
      unlockAudioPlayback();
      if (seekEnginePlayback(startSpokenWord)) {
        spokenWordRef.current = startSpokenWord;
        setAudioResumeSpokenWord(startSpokenWord);
        setAudioResumeIndex(baseIndex);
        setAudioKey(items[baseIndex].key);
        const full = translations[items[baseIndex].key];
        const mapped = full
          ? mapSpokenWordToFull(full, targetText, startSpokenWord)
          : startSpokenWord;
        setAudioWordIndex(mapped);
        const [p, s] = items[baseIndex].key.split(':').map(Number);
        setSpeaking({ p, s, side: 'target' });
        if (audioReading) {
          setAudioStatus(null);
          return;
        }
        if (resumeEnginePlayback()) {
          setAudioReading(true);
          setAudioStatus(null);
          return;
        }
        // Seek worked but resume failed — cold-start below.
      }
    }

    const queueItems = items
      .slice(baseIndex)
      .map((item, i) => ({
        ...item,
        // Keep full sentence audio; seek into the first item when needed.
        startWordIndex: i === 0 ? startSpokenWord : 0,
      }))
      .filter((item) => item.text.trim().length > 0);

    if (!queueItems.length) {
      setAudioStatus('Nothing left to read from here');
      return;
    }

    setAudioResumeIndex(baseIndex);
    setAudioResumeSpokenWord(startSpokenWord);
    spokenWordRef.current = startSpokenWord;

    // Cancel any in-flight TTS (paused leftover or active read) once, then
    // start a fresh generation — avoids pause/jump races that dropped seeks.
    audioReadGen.current += 1;
    audioSessionLiveRef.current = false;
    activeClipTextRef.current = '';
    stopPiperPlayback();
    stopMmsPlayback();
    stopPlusPlayback();
    stopSpeaking();

    unlockAudioPlayback();
    const readGen = audioReadGen.current;
    audioSessionLiveRef.current = true;
    setAudioReading(true);

    let queuePos = 0;
    let activePartText = items[baseIndex]?.text ?? '';
    const onItem = (key: string | null) => {
      if (readGen !== audioReadGen.current) return;
      setAudioKey(key);
      setAudioStatus(null);
      if (!key) return;
      const absoluteIndex = baseIndex + queuePos;
      activePartText = items[absoluteIndex]?.text ?? '';
      activeClipTextRef.current = activePartText;
      const itemStart =
        queuePos === 0 ? startSpokenWord : 0;
      spokenWordRef.current = itemStart;
      setAudioResumeSpokenWord(itemStart);
      setAudioResumeIndex(absoluteIndex);
      if (queuePos > 0) setAudioWordIndex(null);
      queuePos += 1;
      const [p, s] = key.split(':').map(Number);
      setSpeaking({ p, s, side: 'target' });
      const el = scrollerRef.current?.querySelector(
        `[data-sent="${key}"]`,
      ) as HTMLElement | null;
      el?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    };
    const onWord = (progress: WordProgress) => {
      if (readGen !== audioReadGen.current) return;
      // Clips are full sentence parts; wordIndex is already absolute in the part.
      const partWordIndex = progress.wordIndex;
      spokenWordRef.current = partWordIndex;
      setAudioResumeSpokenWord(partWordIndex);
      const full = translations[progress.key];
      const mapped = full
        ? mapSpokenWordToFull(full, activePartText, partWordIndex)
        : partWordIndex;
      setAudioWordIndex(mapped);
    };
    const onDone = () => {
      if (readGen !== audioReadGen.current) return;
      audioSessionLiveRef.current = false;
      activeClipTextRef.current = '';
      setAudioReading(false);
      setAudioKey(null);
      setAudioWordIndex(null);
      setSpeaking(null);
      setAudioStatus(null);
      setAudioResumeIndex(0);
      setAudioResumeSpokenWord(0);
      spokenWordRef.current = 0;
    };

    const onProg = (label: string) => (prog: {
      phase: string;
      loaded: number;
      total: number;
    }) => {
      if (prog.phase === 'download' && prog.total > 0) {
        setAudioStatus(
          `Downloading ${label} ${Math.round((prog.loaded / prog.total) * 100)}%`,
        );
      } else if (prog.phase === 'synthesize') {
        setAudioStatus('Synthesizing…');
      }
    };

    const resuming = baseIndex > 0 || startSpokenWord > 0;

    if (usePiper) {
      setAudioStatus(resuming ? 'Resuming…' : 'Loading Piper…');
      void speakPiperQueue(
        queueItems,
        book.targetLang,
        settings.piperVoiceByLang[book.targetLang],
        settings.ttsRate,
        onItem,
        onDone,
        onProg('Piper'),
        (message) => setAudioStatus(message),
        onWord,
      );
      return;
    }

    if (useMms) {
      setAudioStatus(resuming ? 'Resuming…' : 'Loading MMS-TTS…');
      void speakMmsQueue(
        queueItems,
        book.targetLang,
        settings.ttsRate,
        onItem,
        onDone,
        onProg('MMS-TTS'),
        (message) => setAudioStatus(message),
        onWord,
      );
      return;
    }

    if (usePlus) {
      setAudioStatus(resuming ? 'Resuming…' : 'Loading neural voice…');
      void speakPlusQueue(
        queueItems,
        book.targetLang,
        settings.ttsRate,
        onItem,
        onDone,
        onProg('voice'),
        (message) => setAudioStatus(message),
        onWord,
      );
      return;
    }

    audioSessionLiveRef.current = false;
    setAudioReading(false);
    setAudioStatus(`No neural voice for ${langName(book.targetLang)}`);
  }

  /** Start (or jump) page reading at a translation sentence, optionally mid-word. */
  function startFromTranslation(
    key: string,
    fullWordIndex: number | null = null,
  ) {
    if (!canReadAloud) return;
    const items = buildReadItems();
    if (!items.length) {
      setAudioStatus(
        pageTranslating
          ? 'Still translating this page… try Read again in a moment'
          : 'No translations ready to read on this page',
      );
      return;
    }

    let queueIndex: number;
    let spokenWordIndex: number;
    if (fullWordIndex === null) {
      queueIndex = items.findIndex((item) => item.key === key);
      spokenWordIndex = 0;
    } else {
      ({ queueIndex, spokenWordIndex } = queuePosForWord(
        items,
        key,
        fullWordIndex,
      ));
    }
    if (queueIndex < 0) {
      setAudioStatus('That line isn’t ready to read yet');
      return;
    }

    setAudioKey(key);
    setAudioWordIndex(fullWordIndex);
    const [p, s] = key.split(':').map(Number);
    setSpeaking({ p, s, side: 'target' });
    // Close dictionary / alignment so the jump is obvious.
    setPopover(null);
    setExpanded(null);
    setWordAlign(null);
    startAudioReader({ queueIndex, spokenWordIndex });
  }

  // Space toggles pause/resume for page Read and stops any other audio.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.code !== 'Space' && e.key !== ' ') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();

      const anythingPlaying =
        audioReading ||
        Boolean(speaking) ||
        isPhonemeAudioPlaying() ||
        isBrowserSpeaking();

      if (anythingPlaying) {
        pauseEverything();
        return;
      }

      // Soft-paused page Read → resume (same as the Pause/Resume button).
      if (canReadAloud && (audioSessionLiveRef.current || audioKey)) {
        startAudioReader();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  function onWordClick(
    e: { clientX: number; clientY: number; stopPropagation: () => void },
    word: string,
    context: string,
    fromSource: boolean,
  ) {
    e.stopPropagation();
    setPopover({
      word,
      context,
      sourceLang: fromSource ? book.sourceLang : book.targetLang,
      targetLang: fromSource ? book.targetLang : book.sourceLang,
      x: e.clientX,
      y: e.clientY,
    });
  }

  function clearWordPress() {
    if (wordPressTimer.current) {
      window.clearTimeout(wordPressTimer.current);
      wordPressTimer.current = null;
    }
  }

  function beginWordPress(
    e: React.PointerEvent,
    word: string,
    context: string,
    fromSource: boolean,
  ) {
    wordPressFired.current = false;
    clearWordPress();
    const x = e.clientX;
    const y = e.clientY;
    wordPressTimer.current = window.setTimeout(() => {
      wordPressFired.current = true;
      onWordClick(
        { clientX: x, clientY: y, stopPropagation: () => {} },
        word,
        context,
        fromSource,
      );
    }, 480);
  }

  function endWordPress() {
    clearWordPress();
  }

  function showIpaSymbol(symbol: string, x: number, y: number) {
    if (ipaHoverCloseTimer.current) {
      window.clearTimeout(ipaHoverCloseTimer.current);
      ipaHoverCloseTimer.current = null;
    }
    setIpaSymbolHover({ symbol, x, y });
  }

  function goToPage(next: number) {
    if (next < 0 || next >= pages.length) return;
    stopAudioReader({ resetResume: true });
    setExpanded(null);
    setWordAlign(null);
    setPopover(null);
    setPageIndex(next);
  }

  const layout = settings.layout;
  const fontSize = settings.fontSize;

  if (pageLoading || prepareError) {
    return (
      <div className="reader-preparing">
        <button type="button" className="ghost back-floating" onClick={onBack}>
          ← Library
        </button>
        {prepareError ? (
          <div className="translate-screen">
            <div className="translate-popup">
              <p className="brand-mark">Pairread</p>
              <h2>Translation failed</h2>
              <p className="error">{prepareError}</p>
              <button type="button" className="primary" onClick={onBack}>
                Back to library
              </button>
            </div>
          </div>
        ) : (
          <TranslateProgress
            title={book.title}
            sourceLang={book.sourceLang}
            targetLang={book.targetLang}
            done={progress.done}
            total={progress.total}
            resumed={progress.resumed}
            pageLabel={pageLabel}
            onCancel={onBack}
          />
        )}
      </div>
    );
  }

  return (
    <div className="reader-shell">
      <header className="reader-bar">
        <button type="button" className="ghost" onClick={onBack}>
          ← Library
        </button>
        <div className="reader-title">
          <h1>{book.title}</h1>
          {pageLabel && <p>{pageLabel}</p>}
        </div>
        <div className="reader-controls">
          <div className="reader-lang-pair" role="group" aria-label="Languages">
            <label className="compact">
              Book
              <select
                value={book.sourceLang}
                onChange={(e) =>
                  void changeBookLanguages(
                    e.target.value as LangCode,
                    book.targetLang,
                  )
                }
              >
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <span className="reader-lang-arrow" aria-hidden>
              →
            </span>
            <label className="compact">
              Translate to
              <select
                value={book.targetLang}
                onChange={(e) =>
                  void changeBookLanguages(
                    book.sourceLang,
                    e.target.value as LangCode,
                  )
                }
              >
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="compact">
            Voice
            {usePiper ? (
              <select
                value={selectedPiperVoice ?? ''}
                disabled={!piperVoices.length}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id && !piperVoices.some((v) => v.id === id)) return;
                  if (audioReading) stopAudioReader();
                  onSettingsChange({
                    ...settings,
                    piperVoiceByLang: {
                      ...settings.piperVoiceByLang,
                      [book.targetLang]: id || undefined,
                    },
                  });
                }}
              >
                {piperVoices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            ) : (
              <select value={fallbackEngineLabel ?? ''} disabled>
                <option value={fallbackEngineLabel ?? ''}>
                  {fallbackEngineLabel ?? 'No neural voice'}
                </option>
              </select>
            )}
          </label>
          <button
            type="button"
            className={`ghost audio-btn ${audioReading || Boolean(audioKey) ? 'on' : ''}`}
            onClick={() => startAudioReader()}
            disabled={!canReadAloud}
            title={
              audioReading
                ? 'Pause reading (Space)'
                : audioKey
                  ? 'Resume from the highlighted word (Space)'
                  : usePiper
                    ? 'Read this page’s translation with Piper (Space pauses)'
                    : useMms
                      ? 'Read with Meta MMS-TTS (Space pauses)'
                      : usePlus
                        ? 'Read with neural TTS (Space pauses)'
                        : `No voice available for ${langName(book.targetLang)}`
            }
          >
            {audioReading
              ? '⏸ Pause'
              : audioKey
                ? '▶ Resume'
                : '▶ Read'}
          </button>
          <label className="compact">
            Size
            <input
              type="range"
              min={14}
              max={28}
              value={fontSize}
              onChange={(e) =>
                onSettingsChange({
                  ...settings,
                  fontSize: Number(e.target.value),
                })
              }
            />
          </label>
          <label className="compact">
            Speed
            <input
              type="range"
              min={0.6}
              max={1.6}
              step={0.1}
              value={settings.ttsRate}
              onChange={(e) =>
                onSettingsChange({
                  ...settings,
                  ttsRate: Number(e.target.value),
                })
              }
            />
          </label>
          <button
            type="button"
            className="ghost"
            onClick={() =>
              onSettingsChange({
                ...settings,
                layout: layout === 'side' ? 'stacked' : 'side',
              })
            }
          >
            {layout === 'side' ? 'Stacked' : 'Side-by-side'}
          </button>
        </div>
      </header>
      {pageTranslating && progress.total > 0 && (
        <p className="voice-hint translating-hint">
          Translating page… {progress.done}/{progress.total}
          {progress.resumed ? ' (using cache)' : ''}
        </p>
      )}
      {(audioStatus || !usePiper) && (
        <p className="voice-hint">
          {audioStatus ??
            (useMms
              ? `Piper has no ${langName(book.targetLang)} voice — using Meta MMS-TTS (real neural speech).`
              : usePlus
                ? `Piper/MMS have no browser ${langName(book.targetLang)} model — using neural TTS (piper-plus).`
                : `No neural voice available for ${langName(book.targetLang)}.`)}
        </p>
      )}

      <nav className="reader-tabs" role="tablist" aria-label="Reader view">
        {(
          [
            ['original', 'Original'],
            ['translation', 'Translation'],
            ['ipa', 'IPA'],
            ['symbols', 'Symbols'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={readerTab === id}
            className={`reader-tab ${readerTab === id ? 'on' : ''}`}
            onClick={() => setReaderTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      {(readerTab === 'ipa' || readerTab === 'symbols') && (
        <p className="voice-hint">
          {ipaSupported
            ? `IPA for the ${langName(ipaLang)} translation${
                usesEspeakFallback(ipaLang) ? ' (eSpeak)' : ''
              }${
                readerTab === 'ipa'
                  ? ' — highlights stay in sync while you Read.'
                  : ' — tap ▶ on a symbol to hear an example.'
              }`
            : `IPA isn’t available for ${langName(ipaLang)} yet (translation language).`}
        </p>
      )}

      <div
        ref={scrollerRef}
        className={`reader-scroll layout-${paneLayout} tab-${readerTab}`}
        style={{ fontSize: `${fontSize}px` }}
      >
        {readerTab === 'symbols' ? (
          <div className="symbols-pane">
            {ipaLoading && (
              <p className="muted">Collecting symbols from this page…</p>
            )}
            {ipaError && <p className="error">{ipaError}</p>}
            {!ipaLoading && (
              <IpaGuide
                symbols={pageIpaSymbols}
                emptyHint={
                  ipaSupported
                    ? 'No IPA symbols on this page yet — open the IPA tab once translations are ready.'
                    : `IPA isn’t available for ${langName(ipaLang)} yet.`
                }
              />
            )}
          </div>
        ) : (
        (currentPage?.paragraphs ?? []).map((para) => (
          <section
            key={para.id}
            className={`para-block ${bookmarks.has(para.index) ? 'bookmarked' : ''}`}
            data-para={para.index}
          >
            <button
              type="button"
              className="bookmark-btn"
              title="Bookmark paragraph"
              onClick={() => void toggleBookmark(para.index)}
            >
              {bookmarks.has(para.index) ? '★' : '☆'}
            </button>

            {para.sentences.map((sent, sIdx) => {
              const k = `${para.index}:${sIdx}`;
              const tr = translations[k];
              const isActive =
                active?.p === para.index && active?.s === sIdx;
              const isExpanded =
                expanded?.p === para.index && expanded?.s === sIdx;
              const speakingHere =
                speaking?.p === para.index && speaking?.s === sIdx;
              const ipaWords = ipaByKey[k];
              const showSource =
                readerTab === 'original' ||
                (readerTab === 'translation' && layout === 'side');
              const showTarget =
                readerTab === 'translation' ||
                (readerTab === 'original' && layout === 'side');
              const ipaOrtho = tr?.trim() ? tr : '';

              return (
                <div
                  key={k}
                  data-sent={k}
                  className={`sentence-pair ${isActive ? 'active' : ''} ${isExpanded ? 'expanded' : ''} ${audioKey === k ? 'audio-current' : ''}${canReadAloud && tr ? ' seekable-line' : ''}${readerTab === 'ipa' ? ' ipa-pair' : ''}`}
                  title={
                    canReadAloud && tr
                      ? 'Click to start reading from this line'
                      : undefined
                  }
                  onMouseEnter={() => setActive({ p: para.index, s: sIdx })}
                  onMouseLeave={() => setActive(null)}
                  onClick={(e) => {
                    if (!canReadAloud || !tr) return;
                    const target = e.target as HTMLElement;
                    if (
                      target.closest(
                        'button, .word-align, .word, a, input, select',
                      )
                    ) {
                      return;
                    }
                    startFromTranslation(k);
                  }}
                >
                  {readerTab === 'ipa' ? (
                    <div
                      className="sent ipa-block"
                      lang={ipaLang}
                    >
                      {canReadAloud && tr && (
                        <button
                          type="button"
                          className={`tts ${speakingHere && speaking?.side === 'target' ? 'on' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            startFromTranslation(k);
                          }}
                          aria-label="Start reading from this line"
                        >
                          ▶
                        </button>
                      )}
                      <div className="ipa-lines">
                        <p className="ipa-ortho">
                          {ipaOrtho ? (
                            (() => {
                              let wordI = 0;
                              return ipaOrtho.split(/(\s+)/).map((tok, i) => {
                                if (/\s+/.test(tok)) return tok;
                                const idx = wordI++;
                                const speakingWord =
                                  audioKey === k && audioWordIndex === idx;
                                return (
                                  <span
                                    key={i}
                                    className={`word${speakingWord ? ' speaking-word' : ''}${canReadAloud && tr ? ' seekable' : ''}`}
                                    onPointerDown={(e) => {
                                      if (tr) beginWordPress(e, tok, tr, false);
                                    }}
                                    onPointerUp={endWordPress}
                                    onPointerCancel={endWordPress}
                                    onPointerLeave={endWordPress}
                                    onContextMenu={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (wordPressFired.current) {
                                        wordPressFired.current = false;
                                        return;
                                      }
                                      if (
                                        canReadAloud &&
                                        tr &&
                                        !e.metaKey &&
                                        !e.ctrlKey &&
                                        !e.altKey
                                      ) {
                                        startFromTranslation(k, idx);
                                      } else if (tr) {
                                        onWordClick(e, tok, tr, false);
                                      }
                                    }}
                                  >
                                    {tok}
                                  </span>
                                );
                              });
                            })()
                          ) : (
                            <span className="muted">
                              {pageTranslating ? 'Translating…' : 'No translation'}
                            </span>
                          )}
                        </p>
                        <p className="ipa-pron" lang="und" translate="no">
                          {!ipaOrtho ? (
                            <span className="muted">…</span>
                          ) : ipaLoading && !ipaWords ? (
                            <span className="muted">…</span>
                          ) : ipaWords?.length ? (
                            ipaWords.map((w, idx) => (
                              <span
                                key={idx}
                                className={`ipa-word${
                                  audioKey === k && audioWordIndex === idx
                                    ? ' speaking-word'
                                    : ''
                                }${canReadAloud && tr ? ' seekable' : ''}`}
                                title={w.word}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (canReadAloud && tr) {
                                    startFromTranslation(k, idx);
                                  }
                                }}
                              >
                                /
                                {w.tokens.length
                                  ? w.tokens.map((sym, si) => (
                                      <span
                                        key={si}
                                        className="ipa-sym"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          const rect = (
                                            e.currentTarget as HTMLElement
                                          ).getBoundingClientRect();
                                          showIpaSymbol(sym, rect.left, rect.bottom);
                                        }}
                                        onMouseEnter={(e) => {
                                          e.stopPropagation();
                                          const rect = (
                                            e.currentTarget as HTMLElement
                                          ).getBoundingClientRect();
                                          showIpaSymbol(sym, rect.left, rect.bottom);
                                        }}
                                        onMouseLeave={() => {
                                          if (ipaHoverCloseTimer.current) {
                                            window.clearTimeout(
                                              ipaHoverCloseTimer.current,
                                            );
                                          }
                                          ipaHoverCloseTimer.current =
                                            window.setTimeout(() => {
                                              setIpaSymbolHover(null);
                                              ipaHoverCloseTimer.current = null;
                                            }, 280);
                                        }}
                                      >
                                        {sym}
                                      </span>
                                    ))
                                  : w.ipa || '…'}
                                /
                              </span>
                            ))
                          ) : (
                            <span className="muted">
                              {ipaError ? '—' : ipaLoading ? '…' : 'No IPA'}
                            </span>
                          )}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <>
                      {showSource && (
                        <div
                          className="sent source"
                          dir={isRtl(book.sourceLang) ? 'rtl' : 'ltr'}
                          lang={book.sourceLang}
                        >
                          <button
                            type="button"
                            className={`tts ${speakingHere && speaking?.side === 'source' ? 'on' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (canReadAloud && tr) {
                                startFromTranslation(k);
                                return;
                              }
                              playSentence(
                                para.index,
                                sIdx,
                                sent,
                                'source',
                                book.sourceLang,
                              );
                            }}
                            aria-label={
                              canReadAloud && tr
                                ? 'Start reading from this line'
                                : 'Read aloud'
                            }
                          >
                            ▶
                          </button>
                          <p
                            onDoubleClick={() =>
                              void openAlignment(para.index, sIdx, sent)
                            }
                          >
                            {sent.split(/(\s+)/).map((tok, i) =>
                              /\s+/.test(tok) ? (
                                tok
                              ) : (
                                <span
                                  key={i}
                                  className="word"
                                  title={
                                    coarsePointer
                                      ? 'Tap to read · hold for dictionary · double-tap the sentence for word pairing'
                                      : 'Click to start reading · Ctrl/⌘-click for dictionary'
                                  }
                                  onPointerDown={(e) =>
                                    beginWordPress(e, tok, sent, true)
                                  }
                                  onPointerUp={endWordPress}
                                  onPointerCancel={endWordPress}
                                  onPointerLeave={endWordPress}
                                  onContextMenu={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (wordPressFired.current) {
                                      wordPressFired.current = false;
                                      return;
                                    }
                                    if (
                                      canReadAloud &&
                                      tr &&
                                      !e.metaKey &&
                                      !e.ctrlKey &&
                                      !e.altKey
                                    ) {
                                      startFromTranslation(k);
                                      return;
                                    }
                                    onWordClick(e, tok, sent, true);
                                  }}
                                >
                                  {tok}
                                </span>
                              ),
                            )}
                          </p>
                        </div>
                      )}
                      {showTarget && (
                        <div
                          className="sent target"
                          dir={isRtl(book.targetLang) ? 'rtl' : 'ltr'}
                          lang={book.targetLang}
                        >
                          {tr && (
                            <button
                              type="button"
                              className={`tts ${speakingHere && speaking?.side === 'target' ? 'on' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (canReadAloud) {
                                  startFromTranslation(k);
                                  return;
                                }
                                playSentence(
                                  para.index,
                                  sIdx,
                                  tr,
                                  'target',
                                  book.targetLang,
                                );
                              }}
                              aria-label="Start reading from this line"
                            >
                              ▶
                            </button>
                          )}
                          <p>
                            {tr &&
                              (() => {
                                let wordI = 0;
                                return tr.split(/(\s+)/).map((tok, i) => {
                                  if (/\s+/.test(tok)) return tok;
                                  const idx = wordI++;
                                  const speakingWord =
                                    audioKey === k && audioWordIndex === idx;
                                  return (
                                    <span
                                      key={i}
                                      className={`word${speakingWord ? ' speaking-word' : ''}${canReadAloud ? ' seekable' : ''}`}
                                      title={
                                        canReadAloud
                                          ? coarsePointer
                                            ? 'Tap to read from here · hold for dictionary'
                                            : 'Click to start reading here · Ctrl/⌘-click for dictionary'
                                          : undefined
                                      }
                                      onPointerDown={(e) =>
                                        beginWordPress(e, tok, tr, false)
                                      }
                                      onPointerUp={endWordPress}
                                      onPointerCancel={endWordPress}
                                      onPointerLeave={endWordPress}
                                      onContextMenu={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (wordPressFired.current) {
                                          wordPressFired.current = false;
                                          return;
                                        }
                                        if (
                                          canReadAloud &&
                                          !e.metaKey &&
                                          !e.ctrlKey &&
                                          !e.altKey
                                        ) {
                                          startFromTranslation(k, idx);
                                          return;
                                        }
                                        onWordClick(e, tok, tr, false);
                                      }}
                                    >
                                      {tok}
                                    </span>
                                  );
                                });
                              })()}
                          </p>
                        </div>
                      )}
                    </>
                  )}

                  {isExpanded && (
                    <div className="word-align">
                      {alignLoading && (
                        <p className="muted">Aligning words…</p>
                      )}
                      {wordAlign && (
                        <ul>
                          {wordAlign.map((pair, i) => (
                            <li key={i}>
                              <span>{pair.source}</span>
                              <span className="sep">→</span>
                              <span>{pair.target || '—'}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        )))}
      </div>

      <footer className="reader-pager">
        <button
          type="button"
          className="ghost"
          disabled={pageIndex <= 0}
          onClick={() => goToPage(pageIndex - 1)}
        >
          ← Previous
        </button>
        <span className="page-indicator">{pageLabel}</span>
        <button
          type="button"
          className="ghost"
          disabled={pageIndex >= pages.length - 1}
          onClick={() => goToPage(pageIndex + 1)}
        >
          Next →
        </button>
      </footer>

      {popover && (
        <WordPopover
          word={popover.word}
          sourceLang={popover.sourceLang}
          targetLang={popover.targetLang}
          context={popover.context}
          x={popover.x}
          y={popover.y}
          onClose={() => setPopover(null)}
        />
      )}
      {ipaSymbolHover && (
        <IpaSymbolPopover
          symbol={ipaSymbolHover.symbol}
          x={ipaSymbolHover.x}
          y={ipaSymbolHover.y}
          onClose={() => setIpaSymbolHover(null)}
          onPointerEnter={() => {
            if (ipaHoverCloseTimer.current) {
              window.clearTimeout(ipaHoverCloseTimer.current);
              ipaHoverCloseTimer.current = null;
            }
          }}
          onPointerLeave={() => {
            ipaHoverCloseTimer.current = window.setTimeout(() => {
              setIpaSymbolHover(null);
              ipaHoverCloseTimer.current = null;
            }, 120);
          }}
        />
      )}
    </div>
  );
}
