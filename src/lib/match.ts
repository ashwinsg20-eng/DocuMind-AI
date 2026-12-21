/** Locating quoted text inside the text items of a PDF page, ignoring spacing, case, hyphens and ligatures. */

export interface PageIndex {
  text: string;
  /** For each character of `text`: the source item and the offset within it. */
  at: Array<[item: number, offset: number]>;
}

export interface Span {
  start: number;
  end: number; // exclusive
}

const IGNORED = /[\s\u00ad\u200b\-\u2010-\u2015]/;

export function normalize(value: string) {
  let out = '';
  for (const char of value) {
    for (const c of char.normalize('NFKC').toLowerCase()) if (!IGNORED.test(c)) out += c;
  }
  return out;
}

export function indexItems(items: string[]): PageIndex {
  let text = '';
  const at: PageIndex['at'] = [];
  items.forEach((item, i) => {
    let offset = 0;
    for (const char of item) {
      const n = normalize(char);
      text += n;
      for (let k = 0; k < n.length; k++) at.push([i, offset]);
      offset += char.length;
    }
  });
  return { text, at };
}

export function findAll(haystack: string, query: string): Span[] {
  const needle = normalize(query);
  const spans: Span[] = [];
  if (!needle) return spans;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) {
    spans.push({ start: i, end: i + needle.length });
  }
  return spans;
}

/**
 * Finds a cited passage. A citation can run across pages or differ slightly from the page's
 * text order, so fall back to matching it sentence by sentence.
 */
export function findPassage(haystack: string, passage: string): Span[] {
  const needle = normalize(passage);
  if (!needle) return [];
  const whole = haystack.indexOf(needle);
  if (whole !== -1) return [{ start: whole, end: whole + needle.length }];

  const spans: Span[] = [];
  for (const part of passage.split(/(?<=[.!?;:])\s+|\n+/)) {
    const n = normalize(part);
    if (n.length < 12) continue;
    const i = haystack.indexOf(n);
    if (i !== -1) spans.push({ start: i, end: i + n.length });
  }
  return spans;
}

/** Splits a span of normalized text back into per-item character ranges. */
export function itemRanges(index: PageIndex, span: Span) {
  const ranges: Array<{ item: number; from: number; to: number }> = [];
  for (let i = span.start; i < span.end; i++) {
    const [item, offset] = index.at[i];
    const last = ranges.at(-1);
    if (last?.item === item) last.to = offset + 1;
    else ranges.push({ item, from: offset, to: offset + 1 });
  }
  return ranges;
}
