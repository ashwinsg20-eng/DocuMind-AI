/** Needs Ollama (with both models) and Qdrant running; the live tests are skipped otherwise. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { DocumentMeta, Message } from '../shared/types';
import { markerStream, verify } from '../server/rag/ground';
import { bm25, chunkPages, fuse } from '../server/rag/text';
import { Store } from '../server/store';

process.env.QDRANT_COLLECTION = 'documind_test';
const { RagEngine } = await import('../server/rag/engine');
const services = await import('../server/rag/services');

/** A minimal valid PDF with one line of text per entry on each page. */
function makePdf(pages: string[][]) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = pages.map((lines) => {
    const body = `BT /F1 11 Tf 50 780 Td 16 TL ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`;
    objects.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length} 0 R >>`);
    return `${objects.length} 0 R`;
  });
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${pdf}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
}

describe('retrieval building blocks', () => {
  it('chunks within page boundaries with overlap', () => {
    const page = Array.from({ length: 12 }, (_, i) => `Sentence number ${i} talks about the topic.`).join(' ');
    const chunks = chunkPages([page, 'Second page.'], 200, 60);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.at(-1)).toEqual({ page: 2, text: 'Second page.' });
    const [a, b] = chunks;
    expect(a.text).toContain(b.text.split('. ')[0]);
    expect(chunks.slice(0, -1).every((c) => c.page === 1 && c.text.length <= 250)).toBe(true);
  });

  it('ranks keywords with BM25 and fuses rankings by rank', () => {
    const chunks = ['cats sleep all day', 'supplier concentration is a risk', 'revenue rose'].map((text) => ({ page: 1, text }));
    expect(bm25(chunks, 'supplier risk', 5)).toEqual([1]);
    expect(fuse([[1, 2, 3], [3, 1]], 3)).toEqual([1, 3, 2]);
  });
});

describe('grounding', () => {
  const sources = [{ page: 4, text: 'Revenue increased by 14 percent in 2025. Hiring slowed in the second half.' }];

  it('strips markers from the stream and attaches them to the sentence before', () => {
    let text = '';
    const seen: [string, number[]][] = [];
    const stream = markerStream((t) => (text += t), (s, ids) => seen.push([s.trim(), ids]));
    for (const piece of ['Revenue rose 3.5', ' points. [', '1] Hiring ', 'slowed [2, 3].\nDone']) stream.push(piece);
    stream.end();
    expect(text.replace(/ +/g, ' ')).toBe('Revenue rose 3.5 points. Hiring slowed.\nDone');
    expect(seen).toEqual([['Revenue rose 3.5 points.', [1]], ['Hiring slowed.', [2, 3]], ['Done', []]]);
  });

  it('quotes the source for supported claims only', () => {
    expect(verify('Revenue increased by 14 percent in 2025.', [1], sources)).toEqual([
      { citedText: 'Revenue increased by 14 percent in 2025.', startPage: 4, endPage: 4 },
    ]);
    expect(verify('Revenue increased by 40 percent in 2025.', [1], sources)).toEqual([]);
    expect(verify('The company opened offices on Mars.', [1], sources)).toEqual([]);
    expect(verify('Hiring slowed in the second half.', [9], sources)).toHaveLength(1);
  });
});

const live = await services
  .missingModels()
  .then(async (missing) => (await services.pingQdrant(), missing.length === 0))
  .catch(() => false);

describe.runIf(live)('live pipeline', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'documind-rag-'));
  const store = new Store(dir);
  const doc: DocumentMeta = { id: '00000000-0000-4000-8000-000000000001', name: 'report.pdf', size: 1, pages: null, favorite: false, createdAt: '' };
  fs.writeFileSync(
    store.pdfPath(doc),
    makePdf([
      ['Annual report.', 'Revenue increased by 14 percent compared with the previous year.', 'Growth came mostly from subscription renewals.'],
      ['Operations.', 'The company opened a new warehouse in Pune in March.', 'Staff turnover fell during the year.'],
      ['Risks.', 'Supplier concentration remains the largest operational risk.', 'A single vendor provides 70 percent of components.'],
    ]),
  );
  const engine = new RagEngine(store);
  afterAll(async () => {
    await engine.remove(doc);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('indexes persistently and retrieves the right page', async () => {
    expect(await engine.index(doc)).toBe(3);
    const saved = fs.statSync(path.join(dir, 'index', `${doc.id}.json`)).mtimeMs;
    const [top] = await new RagEngine(store).retrieve(doc, 'What is the biggest risk to operations?', 2);
    expect(top.page).toBe(3);
    expect(fs.statSync(path.join(dir, 'index', `${doc.id}.json`)).mtimeMs).toBe(saved);
  }, 180_000);

  it('answers locally with a citation copied from the PDF', async () => {
    const question: Message = { id: 'q', role: 'user', segments: [{ text: 'Where did the company open a new warehouse?', citations: [] }], createdAt: '' };
    let text = '';
    const pages: number[] = [];
    const note = await engine.answer([doc], [question], 'low', new AbortController().signal, (e) => {
      if (e.type === 'text') text += e.text;
      if (e.type === 'citation') pages.push(e.citation.startPage);
    });
    console.log({ answer: text, pages, note });
    expect(text).toMatch(/Pune/);
    expect(text).not.toMatch(/\[\d/);
    expect(pages).toContain(2);
  }, 300_000);
});

describe.runIf(live)('several documents', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'documind-multi-'));
  const store = new Store(dir);
  const engine = new RagEngine(store);
  const docs: DocumentMeta[] = ['north.pdf', 'south.pdf'].map((name, i) => ({ id: `multi-${i}`, name, size: 0, pages: 1, favorite: false, createdAt: '' }));
  afterAll(async () => {
    for (const doc of docs) await engine.remove(doc);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('cites each document for its own value and compares them', async () => {
    docs.forEach((doc, i) => fs.writeFileSync(store.pdfPath(doc), makePdf([['Quotation from the workshop', `Total amount: ${i ? '900' : '500'}`]])));
    let text = '';
    const cited: (string | undefined)[] = [];
    const question: Message = { id: 'q', role: 'user', segments: [{ text: 'Compare the total amount in both documents', citations: [] }], createdAt: '' };
    await engine.answer(docs, [question], 'low', new AbortController().signal, (event) => {
      if (event.type === 'text') text += event.text;
      if (event.type === 'citation') cited.push(event.citation.documentId);
    });
    expect(cited).toEqual(['multi-0', 'multi-1']);
    expect(text).toContain('south.pdf (Total amount: 900) is higher than north.pdf (Total amount: 500) by 400');
  }, 120_000);
});

describe.runIf(live)('vector ownership', () => {
  it('returns nothing when the account does not match the document', async () => {
    const docId = 'owned-vector-check';
    const vector = Array.from({ length: 768 }, (_, i) => (i ? 0 : 1));
    await services.upsert([{ id: '00000000-0000-5000-a000-000000000001', vector, payload: { ownerId: 'alice', docId, chunk: 0, page: 1 } }]);
    try {
      expect(await services.searchVectors('alice', docId, vector, 5)).toEqual([0]);
      expect(await services.searchVectors('bobby', docId, vector, 5)).toEqual([]);
      expect(await services.countVectors('bobby', docId)).toBe(0);
    } finally {
      await services.deleteVectors(docId);
    }
  });
});
