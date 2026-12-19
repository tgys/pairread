import { useEffect, useState } from 'react';
import { lookupWord, type DictionaryResult } from '../lib/dictionary';
import type { LangCode } from '../types';

interface Props {
  word: string;
  sourceLang: LangCode;
  targetLang: LangCode;
  context: string;
  x: number;
  y: number;
  onClose: () => void;
}

export function WordPopover({
  word,
  sourceLang,
  targetLang,
  context,
  x,
  y,
  onClose,
}: Props) {
  const [result, setResult] = useState<DictionaryResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setResult(null);
    setError(null);
    lookupWord(word, sourceLang, targetLang, context)
      .then((r) => {
        if (!cancelled) setResult(r);
      })
      .catch(() => {
        if (!cancelled) setError('Could not look up this word.');
      });
    return () => {
      cancelled = true;
    };
  }, [word, sourceLang, targetLang, context]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const left = Math.min(x, window.innerWidth - 320);
  const top = Math.min(y + 12, window.innerHeight - 280);

  return (
    <>
      <button className="popover-backdrop" aria-label="Close" onClick={onClose} />
      <aside
        className="word-popover"
        style={{ left, top }}
        role="dialog"
        aria-label={`Definition for ${word}`}
      >
        <header>
          <strong>{result?.word ?? word}</strong>
          {result?.phonetic && <span className="phonetic">{result.phonetic}</span>}
          <button type="button" className="icon-btn" onClick={onClose}>
            ×
          </button>
        </header>
        {!result && !error && <p className="muted">Looking up…</p>}
        {error && <p className="error">{error}</p>}
        {result?.translation && (
          <p className="translation-line">{result.translation}</p>
        )}
        {result?.meanings.map((m, i) => (
          <div key={i} className="meaning">
            {m.partOfSpeech && m.partOfSpeech !== 'translation' && (
              <em>{m.partOfSpeech}</em>
            )}
            <ul>
              {m.definitions.map((d, j) => (
                <li key={j}>{d}</li>
              ))}
            </ul>
          </div>
        ))}
      </aside>
    </>
  );
}
