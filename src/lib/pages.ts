import type { Paragraph } from '../types';

export interface Page {
  index: number;
  /** Inclusive start paragraph index */
  start: number;
  /** Exclusive end paragraph index */
  end: number;
  paragraphs: Paragraph[];
}

/** Aim for roughly one screen of bilingual text per page. */
const TARGET_CHARS = 2800;
const MAX_PARAS = 14;

export function buildPages(paragraphs: Paragraph[]): Page[] {
  if (!paragraphs.length) return [];

  const pages: Page[] = [];
  let start = 0;
  let chars = 0;
  let count = 0;

  for (let i = 0; i < paragraphs.length; i++) {
    const len = paragraphs[i].text.length;
    const wouldExceed =
      count > 0 && (chars + len > TARGET_CHARS || count >= MAX_PARAS);

    if (wouldExceed) {
      pages.push({
        index: pages.length,
        start,
        end: i,
        paragraphs: paragraphs.slice(start, i),
      });
      start = i;
      chars = 0;
      count = 0;
    }

    chars += len;
    count += 1;
  }

  if (start < paragraphs.length) {
    pages.push({
      index: pages.length,
      start,
      end: paragraphs.length,
      paragraphs: paragraphs.slice(start),
    });
  }

  return pages;
}

export function pageIndexForParagraph(
  pages: Page[],
  paragraphIndex: number,
): number {
  if (!pages.length) return 0;
  const found = pages.findIndex(
    (p) => paragraphIndex >= p.start && paragraphIndex < p.end,
  );
  return found >= 0 ? found : 0;
}
