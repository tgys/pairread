/** Split text into paragraphs, then into sentences. */

const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'approx',
  'dept', 'univ', 'fig', 'vol', 'no', 'nos', 'op', 'cit', 'al', 'inc', 'ltd',
  'co', 'corp', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept',
  'oct', 'nov', 'dec', 'a.m', 'p.m', 'i.e', 'e.g', 'u.s', 'u.k',
]);

export function splitParagraphs(raw: string): string[] {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split(/\n\s*\n+/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length > 0);
}

export function splitSentences(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  // CJK / Greek-aware sentence end punctuation
  if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(trimmed)) {
    const parts = trimmed
      .split(/(?<=[。！？；!?;])\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    return parts.length ? parts : [trimmed];
  }

  // Greek: ; / ; = question mark, · = ano teleia (semicolon). Don't require
  // whitespace after the mark — translators often omit it.
  if (/[\u0370-\u03ff\u1f00-\u1fff]/.test(trimmed)) {
    const parts = trimmed
      .split(/(?<=[.!;;?·…])\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length) return parts;
  }

  const tokens: string[] = [];
  let buf = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    buf += ch;
    if (!/[.!?…]/.test(ch)) continue;

    // ellipsis
    if (ch === '.' && trimmed[i + 1] === '.' && trimmed[i + 2] === '.') {
      buf += trimmed[i + 1] + trimmed[i + 2];
      i += 2;
      continue;
    }

    const before = buf.slice(0, -1);
    const word = before.match(/([A-Za-zÀ-ÿ]+)$/)?.[1]?.toLowerCase() ?? '';
    if (ABBREVIATIONS.has(word) || /^\d+$/.test(word)) continue;
    // initials like "J."
    if (/^[A-Za-z]$/.test(word) && ch === '.') continue;

    const next = trimmed.slice(i + 1).match(/^\s*([A-Za-zÀ-ÿ"“‘(])/)?.[1];
    if (next && /[a-zà-ÿ]/.test(next) && ch === '.') continue;

    tokens.push(buf.trim());
    buf = '';
  }
  if (buf.trim()) tokens.push(buf.trim());
  return tokens.length ? tokens : [trimmed];
}

export function guessTitleFromFilename(name: string): string {
  return name
    .replace(/\.(epub|pdf|txt|md)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Untitled';
}
