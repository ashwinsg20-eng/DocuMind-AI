/**
 * Benchmarks retrieval (BM25, vector, hybrid) and answering on the labeled set in dataset.json.
 * Needs Ollama and Qdrant. `--retrieval` skips the slower answering part.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Benchmark, DocumentMeta, RetrievalScore } from '../shared/types';
import { Store } from '../server/store';

// A collection and folder of its own: the app's documents are never touched.
process.env.QDRANT_COLLECTION = 'documind_eval';
const { RagEngine } = await import('../server/rag/engine');
const services = await import('../server/rag/services');

interface Question {
  doc: string;
  question: string;
  /** Pages that hold the answer. Absent when the documents cannot answer. */
  pages?: number[];
  /** Strings a correct answer must contain. */
  answer?: string[];
}

/** A minimal valid PDF with one line of text per entry on each page. */
function makePdf(pages: string[][]) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = pages.map((lines) => {
    const body = `BT /F1 11 Tf 40 780 Td 16 TL ${lines.map((l) => `(${l.replace(/[\\()]/g, '\\$&')}) Tj T*`).join(' ')} ET`;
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

const median = (values: number[]) => Math.round([...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]);
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const share = (part: number, whole: number) => (whole ? part / whole : 0);
const REFUSAL = /^(?:The document does not contain that information\.|I could not confirm an answer to this from the document\.)$/;

// `--set holdout` runs questions that were never used to tune the app.
const set = process.argv.includes('--set') ? process.argv[process.argv.indexOf('--set') + 1] : 'dataset';
const dataset = JSON.parse(fs.readFileSync(`eval/${set}.json`, 'utf8')) as { documents: Record<string, string[][]>; questions: Question[] };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'documind-eval-'));
const store = new Store(dir);
const engine = new RagEngine(store);
const docs = new Map<string, DocumentMeta>();

try {
  let chunks = 0;
  for (const [name, pages] of Object.entries(dataset.documents)) {
    const doc: DocumentMeta = { id: `eval-${docs.size}`, name, size: 0, pages: pages.length, favorite: false, createdAt: new Date().toISOString() };
    fs.writeFileSync(store.pdfPath(doc), makePdf(pages));
    docs.set(name, doc);
    await engine.index(doc);
    chunks += JSON.parse(fs.readFileSync(path.join(dir, 'index', `${doc.id}.json`), 'utf8')).chunks.length;
  }
  const answerable = dataset.questions.filter((q) => q.pages);
  // Load the models first, so latency does not include a cold start.
  await engine.retrieve(docs.get(answerable[0].doc)!, 'warm up', 1);

  const retrieval = {} as Benchmark['retrieval'];
  for (const method of ['bm25', 'vector', 'hybrid'] as const) {
    const rows: { r1: number; r3: number; r5: number; rr: number; ms: number }[] = [];
    for (const q of answerable) {
      const started = performance.now();
      const found = (await engine.retrieve(docs.get(q.doc)!, q.question, 5, method)).map((c) => c.page);
      const ms = performance.now() - started;
      const recall = (k: number) => q.pages!.filter((p) => found.slice(0, k).includes(p)).length / q.pages!.length;
      const rank = found.findIndex((p) => q.pages!.includes(p));
      rows.push({ r1: recall(1), r3: recall(3), r5: recall(5), rr: rank < 0 ? 0 : 1 / (rank + 1), ms });
    }
    retrieval[method] = {
      recall1: mean(rows.map((r) => r.r1)),
      recall3: mean(rows.map((r) => r.r3)),
      recall5: mean(rows.map((r) => r.r5)),
      mrr: mean(rows.map((r) => r.rr)),
      latencyMs: median(rows.map((r) => r.ms)),
    } satisfies RetrievalScore;
  }
  console.table(retrieval);

  let answers: Benchmark['answers'] = null;
  if (!process.argv.includes('--retrieval')) {
    let correct = 0;
    let rejected = 0;
    let citations = 0;
    let relevant = 0;
    const times: number[] = [];
    for (const [i, q] of dataset.questions.entries()) {
      const texts: string[] = [];
      const cited: number[] = [];
      const started = performance.now();
      await engine.answer(
        [docs.get(q.doc)!],
        [{ id: `q${i}`, role: 'user', segments: [{ text: q.question, citations: [] }], createdAt: new Date().toISOString() }],
        'medium',
        new AbortController().signal,
        (event) => {
          if (event.type === 'text') texts.push(event.text.trim());
          if (event.type === 'citation') cited.push(event.citation.startPage);
        },
      );
      times.push(performance.now() - started);
      const said = texts.filter(Boolean);
      const refused = said.length > 0 && said.every((t) => REFUSAL.test(t));
      let ok: boolean;
      if (q.pages) {
        ok = !refused && q.answer!.every((a) => said.join(' ').toLowerCase().includes(a.toLowerCase()));
        correct += Number(ok);
        citations += cited.length;
        relevant += cited.filter((p) => q.pages!.includes(p)).length;
      } else {
        ok = refused;
        rejected += Number(ok);
      }
      console.log(`${ok ? 'pass' : 'FAIL'} ${q.question}${ok ? '' : ` -> ${said.join(' ')}`}`);
    }
    answers = {
      answerable: answerable.length,
      unanswerable: dataset.questions.length - answerable.length,
      citations,
      accuracy: share(correct, answerable.length),
      citationAccuracy: citations ? relevant / citations : null,
      rejectionRate: share(rejected, dataset.questions.length - answerable.length),
      responseMs: median(times),
    };
    console.table(answers);
  }

  const result: Benchmark = { ranAt: new Date().toISOString(), model: services.MODEL, questions: dataset.questions.length, chunks, retrieval, answers };
  const out = path.join(process.env.DATA_DIR ?? 'data', 'eval');
  fs.mkdirSync(out, { recursive: true });
  const file = set === 'dataset' ? 'results.json' : `results-${set}.json`;
  fs.writeFileSync(path.join(out, file), JSON.stringify(result, null, 2));
  console.log(`Saved to ${path.join(out, file)}`);
} finally {
  for (const doc of docs.values()) await engine.remove(doc).catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
}
