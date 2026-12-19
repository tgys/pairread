import { guessTitleFromFilename } from './sentences';
import { parseEpub } from './parseEpub';
import { parseTxt } from './parseTxt';
import {
  detectLanguage,
  sampleTextFromParagraphs,
  type DetectResult,
} from './detectLang';
import type { BookMeta, Paragraph } from '../types';

export interface ParsedBookDraft {
  title: string;
  fileName: string;
  fileType: BookMeta['fileType'];
  paragraphs: Paragraph[];
  detection: DetectResult;
  preview: string;
}

function fileType(name: string): BookMeta['fileType'] {
  const lower = name.toLowerCase();
  if (lower.endsWith('.epub')) return 'epub';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.md')) return 'md';
  return 'txt';
}

export async function parseBookFile(file: File): Promise<ParsedBookDraft> {
  const type = fileType(file.name);
  let title = guessTitleFromFilename(file.name);
  let paragraphs: Paragraph[];

  if (type === 'epub') {
    const parsed = await parseEpub(file);
    title = parsed.title;
    paragraphs = parsed.paragraphs;
  } else if (type === 'pdf') {
    const { parsePdf } = await import('./parsePdf');
    const parsed = await parsePdf(file);
    title = parsed.title;
    paragraphs = parsed.paragraphs;
  } else {
    paragraphs = await parseTxt(file);
  }

  if (!paragraphs.length) {
    throw new Error('No readable text found in that file.');
  }

  const MAX_PARAS = 8000;
  if (paragraphs.length > MAX_PARAS) {
    paragraphs = paragraphs.slice(0, MAX_PARAS);
  }

  const sample = sampleTextFromParagraphs(paragraphs);
  const detection = await detectLanguage(sample);

  return {
    title,
    fileName: file.name,
    fileType: type,
    paragraphs,
    detection,
    preview: sample.slice(0, 280).trim(),
  };
}
