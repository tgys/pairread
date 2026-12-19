import * as pdfjs from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { paragraphsFromRaw } from './parseTxt';
import type { Paragraph } from '../types';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;

export async function parsePdf(file: File): Promise<{
  title: string;
  paragraphs: Paragraph[];
}> {
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const meta = await doc.getMetadata().catch(() => null);
  const info = meta?.info as { Title?: string } | undefined;
  const title =
    info?.Title?.trim() || file.name.replace(/\.pdf$/i, '') || 'Untitled PDF';

  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let line = '';
    let lastY: number | null = null;
    const lines: string[] = [];

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const y = Math.round(item.transform[5]);
      if (lastY !== null && Math.abs(y - lastY) > 4) {
        lines.push(line.trim());
        line = '';
      }
      line += item.str + (item.hasEOL ? '\n' : '');
      lastY = y;
    }
    if (line.trim()) lines.push(line.trim());
    pages.push(lines.join('\n'));
  }

  // Heuristic: join hyphenated line breaks, then paragraph-split
  const joined = pages
    .join('\n\n')
    .replace(/(\w)-\n(\w)/g, '$1$2')
    .replace(/([^\n])\n(?!\n)/g, '$1 ');

  const paragraphs = paragraphsFromRaw(joined);
  if (!paragraphs.length) throw new Error('Could not extract text from PDF');
  return { title, paragraphs };
}
