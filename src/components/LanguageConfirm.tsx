import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { LANGUAGES, langName } from '../lib/languages';
import {
  detectLanguage,
  sampleTextFromParagraphs,
} from '../lib/detectLang';
import type { ParsedBookDraft } from '../lib/parseBook';
import type { LangCode } from '../types';

interface Props {
  draft: ParsedBookDraft;
  defaultTarget: LangCode;
  fallbackSource: LangCode;
  busy?: boolean;
  onConfirm: (sourceLang: LangCode, targetLang: LangCode, title: string) => void;
  onCancel: () => void;
}

export function LanguageConfirm({
  draft,
  defaultTarget,
  fallbackSource,
  busy,
  onConfirm,
  onCancel,
}: Props) {
  const initialSource =
    draft.detection.lang ?? fallbackSource;
  const initialTarget =
    defaultTarget === initialSource
      ? LANGUAGES.find((l) => l.code !== initialSource)?.code ?? 'en'
      : defaultTarget;

  const [title, setTitle] = useState(draft.title);
  const [sourceLang, setSourceLang] = useState<LangCode>(initialSource);
  const [targetLang, setTargetLang] = useState<LangCode>(initialTarget);
  const [detected, setDetected] = useState(draft.detection);
  const [error, setError] = useState<string | null>(null);

  const detectionNote = useMemo(() => {
    if (!detected.lang) {
      return 'Could not detect the book language confidently — please choose it.';
    }
    if (!detected.reliable) {
      return `Guessed ${langName(detected.lang)} from a short sample — please confirm.`;
    }
    return `Detected ${langName(detected.lang)} from the text.`;
  }, [detected]);

  async function redetect() {
    const next = await detectLanguage(
      sampleTextFromParagraphs(draft.paragraphs),
    );
    setDetected(next);
    if (next.lang) {
      setSourceLang(next.lang);
      if (targetLang === next.lang) {
        const other =
          defaultTarget !== next.lang
            ? defaultTarget
            : (LANGUAGES.find((l) => l.code !== next.lang)?.code ?? 'en');
        setTargetLang(other);
      }
    }
  }

  function submit() {
    if (sourceLang === targetLang) {
      setError('Source and translation languages must be different.');
      return;
    }
    if (!title.trim()) {
      setError('Give the book a title.');
      return;
    }
    setError(null);
    onConfirm(sourceLang, targetLang, title.trim());
  }

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  return createPortal(
    <div className="confirm-backdrop" role="presentation" onClick={onCancel}>
      <div
        className="confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <h2 id="confirm-title">Confirm languages</h2>
          <p className="muted">{detectionNote}</p>
        </header>

        <label className="confirm-field">
          Title
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={busy}
          />
        </label>

        <div className="confirm-langs">
          <label className="confirm-field">
            Book is written in
            <select
              value={sourceLang}
              onChange={(e) => setSourceLang(e.target.value as LangCode)}
              disabled={busy}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <span className="arrow" aria-hidden>
            →
          </span>
          <label className="confirm-field">
            Translate to
            <select
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value as LangCode)}
              disabled={busy}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <button
          type="button"
          className="ghost detect-btn"
          onClick={() => void redetect()}
          disabled={busy}
        >
          Auto-detect again
        </button>

        {draft.preview && (
          <blockquote className="text-preview">
            <span className="preview-label">Preview</span>
            {draft.preview}
            {draft.preview.length >= 280 ? '…' : ''}
          </blockquote>
        )}

        {error && <p className="error">{error}</p>}

        <div className="confirm-actions">
          <button type="button" className="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            onClick={submit}
            disabled={busy}
          >
            {busy ? 'Saving…' : 'Start bilingual reading'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
