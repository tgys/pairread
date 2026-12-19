import { saveBook } from './db';
import { parseBookFile, type ParsedBookDraft } from './parseBook';
import type { BookContent, BookMeta, LangCode } from '../types';

export type { ParsedBookDraft };

export async function parseForImport(file: File): Promise<ParsedBookDraft> {
  return parseBookFile(file);
}

export async function saveParsedBook(
  draft: ParsedBookDraft,
  sourceLang: LangCode,
  targetLang: LangCode,
): Promise<BookMeta> {
  if (sourceLang === targetLang) {
    throw new Error('Choose two different languages to translate between.');
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  const meta: BookMeta = {
    id,
    title: draft.title,
    sourceLang,
    targetLang,
    fileName: draft.fileName,
    fileType: draft.fileType,
    createdAt: now,
    updatedAt: now,
    progressIndex: 0,
    bookmarkIndexes: [],
    charCount: draft.paragraphs.reduce((n, p) => n + p.text.length, 0),
    paragraphCount: draft.paragraphs.length,
  };
  const content: BookContent = { bookId: id, paragraphs: draft.paragraphs };
  await saveBook(meta, content);
  return meta;
}

/** Convenience: parse + save in one step (no confirm UI). */
export async function importBookFile(
  file: File,
  sourceLang: LangCode,
  targetLang: LangCode,
): Promise<BookMeta> {
  const draft = await parseBookFile(file);
  return saveParsedBook(draft, sourceLang, targetLang);
}
