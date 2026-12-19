import { useEffect, useState } from 'react';
import { Library } from './components/Library';
import { Reader } from './components/Reader';
import {
  getBook,
  getContent,
  getSettings,
  listBooks,
  saveSettings,
} from './lib/db';
import type { AppSettings, BookContent, BookMeta } from './types';

type View =
  | { name: 'library' }
  | { name: 'reader'; book: BookMeta; content: BookContent };

export default function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [books, setBooks] = useState<BookMeta[]>([]);
  const [view, setView] = useState<View>({ name: 'library' });
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [s, b] = await Promise.all([getSettings(), listBooks()]);
        setSettings(s);
        setBooks(b);
        setReady(true);
      } catch (e) {
        setBootError(
          e instanceof Error
            ? e.message
            : 'Could not open the local library database.',
        );
        setSettings({
          nativeLang: 'en',
          learningLang: 'es',
          ttsRate: 1,
          fontSize: 18,
          layout: 'side',
          piperVoiceByLang: {},
          browserVoiceByLang: {},
        });
        setBooks([]);
        setReady(true);
      }
    })();
  }, []);

  async function updateSettings(next: AppSettings) {
    setSettings(next);
    await saveSettings(next);
  }

  async function openBook(meta: BookMeta) {
    const [fresh, content] = await Promise.all([
      getBook(meta.id),
      getContent(meta.id),
    ]);
    if (!fresh || !content) return;
    setView({ name: 'reader', book: fresh, content });
  }

  if (!ready || !settings) {
    return (
      <div className="boot">
        <p className="brand-mark">Pairread</p>
        <p className="muted">Opening your library…</p>
        {bootError && <p className="error">{bootError}</p>}
      </div>
    );
  }

  if (view.name === 'reader') {
    return (
      <Reader
        book={view.book}
        content={view.content}
        settings={settings}
        onSettingsChange={(s) => void updateSettings(s)}
        onBookChange={(b) => {
          setView({ name: 'reader', book: b, content: view.content });
          setBooks((prev) => prev.map((x) => (x.id === b.id ? b : x)));
        }}
        onBack={() => {
          setView({ name: 'library' });
          void listBooks().then(setBooks);
        }}
      />
    );
  }

  return (
    <Library
      books={books}
      settings={settings}
      onSettingsChange={(s) => void updateSettings(s)}
      onOpen={(b) => void openBook(b)}
      onImported={(b) => {
        setBooks((prev) => [b, ...prev.filter((x) => x.id !== b.id)]);
      }}
      onDeleted={(id) => setBooks((prev) => prev.filter((b) => b.id !== id))}
    />
  );
}
