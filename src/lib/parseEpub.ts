import JSZip from 'jszip';
import { paragraphsFromRaw } from './parseTxt';
import type { Paragraph } from '../types';

function stripHtml(html: string): string {
  const withBreaks = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|section|article)>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) =>
      String.fromCharCode(parseInt(h, 16)),
    );
  return withBreaks;
}

function resolvePath(base: string, rel: string): string {
  if (/^https?:|^data:/.test(rel)) return rel;
  const parts = base.split('/').filter(Boolean);
  parts.pop();
  for (const seg of rel.replace(/^\//, '').split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

export async function parseEpub(file: File): Promise<{
  title: string;
  paragraphs: Paragraph[];
}> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const containerXml = await zip.file('META-INF/container.xml')?.async('text');
  if (!containerXml) throw new Error('Invalid EPUB: missing container.xml');

  const rootMatch = containerXml.match(/full-path="([^"]+)"/);
  if (!rootMatch) throw new Error('Invalid EPUB: no rootfile');
  const opfPath = rootMatch[1];
  const opfDir = opfPath.includes('/')
    ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1)
    : '';
  const opf = await zip.file(opfPath)?.async('text');
  if (!opf) throw new Error('Invalid EPUB: missing OPF');

  const title =
    opf.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/i)?.[1]?.trim() ||
    file.name.replace(/\.epub$/i, '');

  const manifest = new Map<string, { href: string; type: string }>();
  const itemRe =
    /<item\b[^>]*\bid="([^"]+)"[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(opf))) {
    const tag = m[0];
    const id = m[1];
    const href = tag.match(/href="([^"]+)"/i)?.[1];
    const type = tag.match(/media-type="([^"]+)"/i)?.[1] ?? '';
    if (href) manifest.set(id, { href, type });
  }

  const spineIds: string[] = [];
  const itemrefRe = /<itemref\b[^>]*\bidref="([^"]+)"/gi;
  while ((m = itemrefRe.exec(opf))) spineIds.push(m[1]);

  const chunks: string[] = [];
  for (const id of spineIds) {
    const item = manifest.get(id);
    if (!item) continue;
    if (
      !/html|xml|xhtml/i.test(item.type) &&
      !/\.x?html?$/i.test(item.href)
    ) {
      continue;
    }
    const full = resolvePath(opfDir + 'x', item.href);
    const entry =
      zip.file(full) ||
      zip.file(item.href) ||
      zip.file(opfDir + item.href);
    if (!entry) continue;
    const html = await entry.async('text');
    const text = stripHtml(html).trim();
    if (text) chunks.push(text);
  }

  const raw = chunks.join('\n\n');
  if (!raw.trim()) throw new Error('Could not extract text from EPUB');
  return { title, paragraphs: paragraphsFromRaw(raw) };
}
