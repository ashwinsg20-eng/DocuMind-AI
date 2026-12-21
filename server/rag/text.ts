/** Extraction, chunking, keyword search and rank fusion. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { layout, readingOrder, type Item } from './layout';
import { ocrPages } from './ocr';

export interface Chunk {
  page: number;
  text: string;
}

const fonts = path.join(path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')), 'standard_fonts') + '/';

export interface Extracted {
  /** Layout-preserving text of each page. */
  pages: string[];
  /** Positioned words of the pages that had to be read with OCR, keyed by page number. */
  words: Record<number, Item[]>;
}

export async function extractPages(pdf: Buffer, ocrDir: string): Promise<Extracted> {
  const task = getDocument({ data: new Uint8Array(pdf), standardFontDataUrl: fonts, verbosity: 0 });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    const unreadable: number[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      const items = content.items.flatMap((i) =>
        'str' in i ? [{ str: i.str, x: i.transform[4], y: i.transform[5], width: i.width, height: i.height }] : [],
      );
      pages.push(layout(items));
      // Scans and text drawn as shapes leave (almost) nothing to extract.
      if (pages[n - 1].replace(/\s/g, '').length < 20) unreadable.push(n);
    }
    const words: Record<number, Item[]> = {};
    if (unreadable.length) {
      for (const [n, found] of await ocrPages(doc, pdf, unreadable, ocrDir)) {
        if (!found.length) continue;
        words[n] = readingOrder(found);
        pages[n - 1] = layout(found, true);
      }
    }
    return { pages, words };
  } finally {
    await task.destroy();
  }
}

/** Sentences and table rows. */
export const sentences = (text: string) => text.split(/(?<=[.!?])[ ]+|\n+/).filter((s) => s.trim());

/** Chunks never cross a page, so every retrieved passage has one exact page number. */
export function chunkPages(pages: string[], size = 900, overlap = 160): Chunk[] {
  const chunks: Chunk[] = [];
  pages.forEach((page, i) => {
    // Unpunctuated runs (long lists) are cut at word boundaries. Each unit keeps its separator.
    const units = page.split('\n').flatMap((row) => {
      const parts = row
        .split(/(?<=[.!?])[ ]+/)
        .flatMap((s) => (s.length > size ? (s.match(new RegExp(`.{1,${size}}(\\s|$)|\\S{1,${size}}`, 'g')) ?? [s]) : [s]))
        .filter((s) => s.trim());
      return parts.map((s, k) => s.trim() + (k === parts.length - 1 ? '\n' : ' '));
    });
    let current: string[] = [];
    let length = 0;
    let fresh = false;
    const flush = () => chunks.push({ page: i + 1, text: current.join('').trim() });
    for (const unit of units) {
      if (fresh && length + unit.length > size) {
        flush();
        const tail: string[] = [];
        let kept = 0;
        for (let k = current.length - 1; k >= 0 && kept + current[k].length <= overlap; k--) {
          tail.unshift(current[k]);
          kept += current[k].length;
        }
        current = tail;
        length = kept;
        fresh = false;
      }
      current.push(unit);
      length += unit.length;
      fresh = true;
    }
    if (fresh) flush();
  });
  return chunks;
}

const STOP = new Set(
  'a an and are as at be been by did do does for from had has have how in into is it its of on or that the their there this those to was were what when where which who why will with about document page they them he she we you'.split(' '),
);

/** Lower-cased content words with a light plural/tense trim. */
export function tokenize(text: string): string[] {
  return (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+(?:[.,]\p{N}+)*/gu) ?? [])
    .filter((w) => !STOP.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w));
}

/** Okapi BM25. Returns chunk indexes, best first. */
export function bm25(chunks: Chunk[], query: string, limit: number, k1 = 1.5, b = 0.75): number[] {
  const docs = chunks.map((c) => tokenize(c.text));
  const average = docs.reduce((n, d) => n + d.length, 0) / (docs.length || 1);
  const terms = [...new Set(tokenize(query))];
  const df = new Map(terms.map((t) => [t, docs.filter((d) => d.includes(t)).length]));
  return docs
    .map((d, index) => ({
      index,
      score: terms.reduce((sum, t) => {
        const tf = d.filter((w) => w === t).length;
        if (!tf) return sum;
        const idf = Math.log(1 + (docs.length - df.get(t)! + 0.5) / (df.get(t)! + 0.5));
        return sum + (idf * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * d.length) / average));
      }, 0),
    }))
    .filter((r) => r.score > 0)
    .sort((a, z) => z.score - a.score)
    .slice(0, limit)
    .map((r) => r.index);
}

/** Reciprocal Rank Fusion: combines rankings without comparing their raw scores. */
export function fuse(rankings: number[][], limit: number, k = 60): number[] {
  const scores = new Map<number, number>();
  for (const ranking of rankings) ranking.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1)));
  return [...scores].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => id);
}
