import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AppSettings,
  BookContent,
  BookMeta,
  LangCode,
  TranslationCacheEntry,
} from '../types';

interface PairreadDB extends DBSchema {
  books: {
    key: string;
    value: BookMeta;
    indexes: { 'by-updated': number };
  };
  contents: {
    key: string;
    value: BookContent;
  };
  translations: {
    key: string;
    value: TranslationCacheEntry;
  };
  settings: {
    key: string;
    value: AppSettings & { id: string };
  };
}

const DB_NAME = 'pairread';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<PairreadDB>> | null = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<PairreadDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        const books = db.createObjectStore('books', { keyPath: 'id' });
        books.createIndex('by-updated', 'updatedAt');
        db.createObjectStore('contents', { keyPath: 'bookId' });
        db.createObjectStore('translations', { keyPath: 'key' });
        db.createObjectStore('settings', { keyPath: 'id' });
      },
    });
  }
  return dbPromise;
}

export const defaultSettings: AppSettings = {
  nativeLang: 'en',
  learningLang: 'es',
  ttsRate: 1,
  fontSize: 18,
  layout: 'side',
  piperVoiceByLang: {},
  browserVoiceByLang: {},
};

export async function getSettings(): Promise<AppSettings> {
  const db = await getDb();
  const row = await db.get('settings', 'app');
  if (!row) return { ...defaultSettings };
  const { id: _id, ...settings } = row;
  return { ...defaultSettings, ...settings };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const db = await getDb();
  await db.put('settings', { id: 'app', ...settings });
}

export async function listBooks(): Promise<BookMeta[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex('books', 'by-updated');
  return all.reverse();
}

export async function getBook(id: string): Promise<BookMeta | undefined> {
  const db = await getDb();
  return db.get('books', id);
}

export async function getContent(bookId: string): Promise<BookContent | undefined> {
  const db = await getDb();
  return db.get('contents', bookId);
}

export async function saveBook(
  meta: BookMeta,
  content: BookContent,
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['books', 'contents'], 'readwrite');
  await Promise.all([
    tx.objectStore('books').put(meta),
    tx.objectStore('contents').put(content),
    tx.done,
  ]);
}

export async function updateBookMeta(
  id: string,
  patch: Partial<BookMeta>,
): Promise<BookMeta | undefined> {
  const db = await getDb();
  const existing = await db.get('books', id);
  if (!existing) return undefined;
  const next = { ...existing, ...patch, updatedAt: Date.now() };
  await db.put('books', next);
  return next;
}

export async function deleteBook(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['books', 'contents'], 'readwrite');
  await Promise.all([
    tx.objectStore('books').delete(id),
    tx.objectStore('contents').delete(id),
    tx.done,
  ]);
}

export function translationKey(
  sourceLang: LangCode,
  targetLang: LangCode,
  text: string,
): string {
  return `${sourceLang}|${targetLang}|${text}`;
}

export async function getCachedTranslation(
  sourceLang: LangCode,
  targetLang: LangCode,
  text: string,
): Promise<string | null> {
  const db = await getDb();
  const entry = await db.get(
    'translations',
    translationKey(sourceLang, targetLang, text),
  );
  return entry?.translation ?? null;
}

export async function cacheTranslation(
  sourceLang: LangCode,
  targetLang: LangCode,
  source: string,
  translation: string,
): Promise<void> {
  const db = await getDb();
  const key = translationKey(sourceLang, targetLang, source);
  await db.put('translations', {
    key,
    sourceLang,
    targetLang,
    source,
    translation,
    updatedAt: Date.now(),
  });
}
