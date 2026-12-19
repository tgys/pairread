import { langName } from '../lib/languages';
import type { LangCode } from '../types';

interface Props {
  title: string;
  sourceLang: LangCode;
  targetLang: LangCode;
  done: number;
  total: number;
  resumed?: boolean;
  pageLabel?: string;
  onCancel?: () => void;
}

export function TranslateProgress({
  title,
  sourceLang,
  targetLang,
  done,
  total,
  resumed = false,
  pageLabel,
  onCancel,
}: Props) {
  const pct = total === 0 ? 100 : Math.round((done / total) * 100);

  return (
    <div className="translate-screen">
      <div className="translate-glow" aria-hidden />
      <div
        className="translate-popup"
        role="dialog"
        aria-labelledby="translate-progress-title"
        aria-busy="true"
      >
        <p className="brand-mark">Pairread</p>
        <h2 id="translate-progress-title">
          {resumed ? 'Resuming page' : 'Translating page'}
        </h2>
        <p className="translate-book">{title}</p>
        {pageLabel && <p className="muted">{pageLabel}</p>}
        <p className="muted">
          {langName(sourceLang)} → {langName(targetLang)}
        </p>

        <div
          className="progress-track"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <div className="progress-fill" style={{ width: `${pct}%` }} />
        </div>

        <p className="progress-meta">
          {total === 0
            ? 'Nothing to translate'
            : `${done} / ${total} sentences · ${pct}%`}
        </p>

        {onCancel && (
          <button type="button" className="ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
