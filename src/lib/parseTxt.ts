import { splitParagraphs, splitSentences } from './sentences';
import type { Paragraph } from '../types';

export async function parseTxt(file: File): Promise<Paragraph[]> {
  const text = await file.text();
  return paragraphsFromRaw(text);
}

export function paragraphsFromRaw(raw: string): Paragraph[] {
  return splitParagraphs(raw).map((text, index) => ({
    id: `p-${index}`,
    index,
    text,
    sentences: splitSentences(text),
  }));
}
