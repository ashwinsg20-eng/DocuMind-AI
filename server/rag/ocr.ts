/** Local OCR (Tesseract, in WebAssembly) for pages that have no selectable text. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Item } from './layout';

// Bump when rendering or recognition settings change.
const VERSION = 1;
const SCALE = 2.5; // about 180 dpi: readable for Tesseract without large bitmaps

async function startWorker() {
  const { createWorker, PSM } = await import('tesseract.js');
  const cachePath = path.resolve('.models', 'tessdata');
  fs.mkdirSync(cachePath, { recursive: true });
  // The English model (a few MB) is downloaded once, then read from the cache.
  const worker = await createWorker('eng', 1, { cachePath });
  await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1' });
  return worker;
}

async function readPage(doc: PDFDocumentProxy, number: number, worker: Awaited<ReturnType<typeof startWorker>>): Promise<Item[]> {
  const { createCanvas } = await import('@napi-rs/canvas');
  const page = await doc.getPage(number);
  const viewport = page.getViewport({ scale: SCALE });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise;
  const { data } = await worker.recognize(canvas.toBuffer('image/png'), {}, { blocks: true, text: false });
  page.cleanup();

  return (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.flatMap((paragraph) =>
      paragraph.lines.flatMap((line) => {
        const height = (line.bbox.y1 - line.bbox.y0) / SCALE;
        const baseline = (viewport.height - (line.baseline.y0 + line.baseline.y1) / 2) / SCALE;
        return line.words
          // Table borders come through as bars and underscores.
          .filter((w) => w.confidence > 10 && !/^[|[\]_{}]+$/.test(w.text))
          .map((w) => ({
            str: w.text.replace(/^[|[\]]+|[|[\]]+$/g, ''),
            x: w.bbox.x0 / SCALE,
            y: baseline,
            width: (w.bbox.x1 - w.bbox.x0) / SCALE,
            height,
            box: {
              x: w.bbox.x0 / canvas.width,
              y: w.bbox.y0 / canvas.height,
              width: (w.bbox.x1 - w.bbox.x0) / canvas.width,
              height: (w.bbox.y1 - w.bbox.y0) / canvas.height,
            },
          }));
      }),
    ),
  );
}

/** Words of the given pages, from the cache where possible. */
export async function ocrPages(doc: PDFDocumentProxy, pdf: Buffer, pages: number[], cacheDir: string): Promise<Map<number, Item[]>> {
  const file = path.join(cacheDir, `${createHash('sha256').update(pdf).digest('hex')}.json`);
  const saved: { version: number; pages: Record<number, Item[]> } = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : { version: VERSION, pages: {} };
  if (saved.version !== VERSION) saved.pages = {};

  const missing = pages.filter((n) => !saved.pages[n]);
  if (missing.length) {
    fs.mkdirSync(cacheDir, { recursive: true });
    const worker = await startWorker();
    try {
      for (const n of missing) {
        saved.pages[n] = await readPage(doc, n, worker);
        // Saved per page, so an interrupted run resumes where it stopped.
        fs.writeFileSync(file, JSON.stringify({ version: VERSION, pages: saved.pages }));
      }
    } finally {
      await worker.terminate();
    }
  }
  return new Map(pages.map((n) => [n, saved.pages[n]]));
}
