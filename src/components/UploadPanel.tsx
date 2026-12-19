import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { LanguageConfirm } from './LanguageConfirm';
import { parseForImport, saveParsedBook, type ParsedBookDraft } from '../lib/importBook';
import type { BookMeta, LangCode } from '../types';

export interface UploadPanelHandle {
  openFilePicker: () => void;
}

interface Props {
  nativeLang: LangCode;
  learningLang: LangCode;
  onImported: (book: BookMeta) => void;
  onClose?: () => void;
  /** When parent handles file pick + confirm, omit local confirm */
  draft?: ParsedBookDraft | null;
  onDraftClear?: () => void;
}

export const UploadPanel = forwardRef<UploadPanelHandle, Props>(
  function UploadPanel(
    {
      nativeLang,
      learningLang,
      onImported,
      onClose,
      draft: externalDraft,
      onDraftClear,
    },
    ref,
  ) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [dragOver, setDragOver] = useState(false);
    const [localDraft, setLocalDraft] = useState<ParsedBookDraft | null>(null);

    const draft = externalDraft ?? localDraft;

    useImperativeHandle(ref, () => ({
      openFilePicker: () => {
        if (!busy && !saving) inputRef.current?.click();
      },
    }));

    async function handleFile(file: File | undefined) {
      if (!file) return;
      const ok = /\.(epub|pdf|txt|md)$/i.test(file.name);
      if (!ok) {
        setError('Supported formats: EPUB, PDF, TXT, Markdown.');
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const parsed = await parseForImport(file);
        setLocalDraft(parsed);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not read that file.');
      } finally {
        setBusy(false);
        if (inputRef.current) inputRef.current.value = '';
      }
    }

    async function confirmLanguages(
      sourceLang: LangCode,
      targetLang: LangCode,
      title: string,
    ) {
      if (!draft) return;
      setSaving(true);
      setError(null);
      try {
        const book = await saveParsedBook(
          { ...draft, title },
          sourceLang,
          targetLang,
        );
        setLocalDraft(null);
        onDraftClear?.();
        onImported(book);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Import failed.');
      } finally {
        setSaving(false);
      }
    }

    function clearDraft() {
      setLocalDraft(null);
      onDraftClear?.();
    }

    return (
      <div className="upload-panel">
        <div
          className={`dropzone ${dragOver ? 'over' : ''} ${busy ? 'busy' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void handleFile(e.dataTransfer.files[0]);
          }}
          onClick={() => !busy && !saving && inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click();
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".epub,.pdf,.txt,.md,application/epub+zip,application/pdf,text/plain,text/markdown"
            hidden
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
          <div className="drop-icon" aria-hidden>
            ⇪
          </div>
          <p>
            {busy
              ? 'Reading your file & detecting language…'
              : 'Drop EPUB, PDF, or TXT here'}
          </p>
          <p className="muted">
            You’ll confirm languages before translation starts
          </p>
        </div>

        {error && <p className="error">{error}</p>}
        {onClose && !draft && (
          <button type="button" className="ghost" onClick={onClose}>
            Cancel
          </button>
        )}

        {draft && (
          <LanguageConfirm
            draft={draft}
            defaultTarget={nativeLang}
            fallbackSource={learningLang}
            busy={saving}
            onConfirm={(source, target, title) =>
              void confirmLanguages(source, target, title)
            }
            onCancel={clearDraft}
          />
        )}
      </div>
    );
  },
);
