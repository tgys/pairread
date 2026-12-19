import { useRef, useState } from 'react';
import { UploadPanel, type UploadPanelHandle } from './UploadPanel';
import { VoiceSettings } from './VoiceSettings';
import { langName, LANGUAGES } from '../lib/languages';
import { deleteBook } from '../lib/db';
import type { ParsedBookDraft } from '../lib/importBook';
import type { AppSettings, BookMeta, LangCode } from '../types';

interface Props {
  books: BookMeta[];
  settings: AppSettings;
  onSettingsChange: (s: AppSettings) => void;
  onOpen: (book: BookMeta) => void;
  onImported: (book: BookMeta) => void;
  onDeleted: (id: string) => void;
}

function formatChars(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M chars`;
  if (n >= 1000) return `${Math.round(n / 1000)}k chars`;
  return `${n} chars`;
}

export function Library({
  books,
  settings,
  onSettingsChange,
  onOpen,
  onImported,
  onDeleted,
}: Props) {
  const [showUpload, setShowUpload] = useState(true);
  const [parsing, setParsing] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [pendingDraft, setPendingDraft] = useState<ParsedBookDraft | null>(
    null,
  );
  const uploadRef = useRef<UploadPanelHandle>(null);
  const uploadSectionRef = useRef<HTMLDivElement>(null);
  const ctaInputRef = useRef<HTMLInputElement>(null);

  function scrollToUpload() {
    setShowUpload(true);
    requestAnimationFrame(() => {
      uploadSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    });
  }

  function onUploadClick() {
    setShowUpload(true);
    setImportError(null);
    ctaInputRef.current?.click();
    requestAnimationFrame(() => {
      uploadSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    });
  }

  async function handleCtaFile(file: File | undefined) {
    if (!file) return;
    const ok = /\.(epub|pdf|txt|md)$/i.test(file.name);
    if (!ok) {
      setImportError('Supported formats: EPUB, PDF, TXT, Markdown.');
      scrollToUpload();
      return;
    }
    setParsing(true);
    setImportError(null);
    try {
      const { parseForImport } = await import('../lib/importBook');
      const draft = await parseForImport(file);
      setPendingDraft(draft);
      scrollToUpload();
    } catch (e) {
      setImportError(
        e instanceof Error ? e.message : 'Could not read that file.',
      );
      scrollToUpload();
    } finally {
      setParsing(false);
      if (ctaInputRef.current) ctaInputRef.current.value = '';
    }
  }

  return (
    <div className="library-page">
      <input
        ref={ctaInputRef}
        type="file"
        accept=".epub,.pdf,.txt,.md,application/epub+zip,application/pdf,text/plain,text/markdown"
        hidden
        onChange={(e) => void handleCtaFile(e.target.files?.[0])}
      />

      <header className="site-hero">
        <div className="hero-glow" aria-hidden />
        <nav className="top-nav">
          <span className="brand-mark">Pairread</span>
          <div className="lang-pair">
            <label>
              I speak
              <select
                value={settings.nativeLang}
                onChange={(e) =>
                  onSettingsChange({
                    ...settings,
                    nativeLang: e.target.value as LangCode,
                  })
                }
              >
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              I learn
              <select
                value={settings.learningLang}
                onChange={(e) =>
                  onSettingsChange({
                    ...settings,
                    learningLang: e.target.value as LangCode,
                  })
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
        </nav>

        <div className="hero-copy">
          <p className="brand-hero">Pairread</p>
          <h1>Read your own books in two languages at once.</h1>
          <p className="lede">
            Upload EPUB, PDF, or text. Sentences align as you read — with
            dictionary lookup, word pairing, and read-aloud. Everything stays
            on your device.
          </p>
          <div className="hero-actions">
            <button
              type="button"
              className="primary"
              disabled={parsing}
              onClick={onUploadClick}
            >
              {parsing ? 'Detecting language…' : 'Upload a book'}
            </button>
            {books.length > 0 && (
              <a className="ghost-link" href="#shelf">
                Open library
              </a>
            )}
          </div>
          {importError && <p className="error hero-error">{importError}</p>}
        </div>
      </header>

      {showUpload && (
        <div className="upload-section" id="upload" ref={uploadSectionRef}>
          <UploadPanel
            ref={uploadRef}
            nativeLang={settings.nativeLang}
            learningLang={settings.learningLang}
            draft={pendingDraft}
            onDraftClear={() => setPendingDraft(null)}
            onImported={(book) => {
              onImported(book);
              setPendingDraft(null);
              setShowUpload(false);
              onOpen(book);
            }}
            onClose={books.length ? () => setShowUpload(false) : undefined}
          />
        </div>
      )}

      <section className="voice-section" id="voices">
        <VoiceSettings
          settings={settings}
          onSettingsChange={onSettingsChange}
          focusLang={settings.learningLang}
        />
      </section>

      <section className="shelf" id="shelf">
        <div className="shelf-head">
          <h2>Your library</h2>
          {!showUpload && (
            <button
              type="button"
              className="primary small"
              disabled={parsing}
              onClick={onUploadClick}
            >
              Add book
            </button>
          )}
        </div>

        {books.length === 0 ? (
          <p className="empty">
            No books yet. Upload an EPUB, PDF, TXT, or Markdown file to start
            bilingual reading.
          </p>
        ) : (
          <ul className="book-grid">
            {books.map((book) => {
              const pct = Math.min(
                100,
                Math.round(
                  ((book.progressIndex + 1) / Math.max(1, book.paragraphCount)) *
                    100,
                ),
              );
              return (
                <li key={book.id}>
                  <button
                    type="button"
                    className="book-tile"
                    onClick={() => onOpen(book)}
                  >
                    <span className="filetype">{book.fileType}</span>
                    <strong>{book.title}</strong>
                    <span className="meta">
                      {langName(book.sourceLang)} → {langName(book.targetLang)}
                    </span>
                    <span className="meta">
                      {formatChars(book.charCount)} · {pct}% read
                      {book.bookmarkIndexes.length
                        ? ` · ${book.bookmarkIndexes.length} ★`
                        : ''}
                    </span>
                    <span className="progress" aria-hidden>
                      <span style={{ width: `${pct}%` }} />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="delete-book"
                    title="Remove from library"
                    onClick={() => {
                      if (
                        confirm(`Remove “${book.title}” from your library?`)
                      ) {
                        void deleteBook(book.id).then(() => onDeleted(book.id));
                      }
                    }}
                  >
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <footer className="site-foot">
        <p>
          Pairread mirrors DuoReader-style bilingual reading for files you
          upload. Translations use free public APIs and are cached locally.
        </p>
      </footer>
    </div>
  );
}
