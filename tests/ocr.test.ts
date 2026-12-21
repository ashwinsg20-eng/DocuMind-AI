// @vitest-environment node
import { createCanvas } from '@napi-rs/canvas';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { contradicts, verify } from '../server/rag/ground';
import { answerFromStructure, parsePages } from '../server/rag/layout';
import { extractPages } from '../server/rag/text';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'documind-ocr-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A one-page PDF that is only a picture of text, like a scan. */
function scannedPdf(rows: [string, string][]) {
  const canvas = createCanvas(1240, 800);
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 1240, 800);
  g.fillStyle = '#000';
  g.font = '28px Arial';
  rows.forEach(([label, value], i) => {
    g.fillText(label, 100, 100 + i * 70);
    g.fillText(value, 700, 100 + i * 70);
  });
  const image = canvas.toBuffer('image/jpeg');
  const draw = 'q 595 0 0 384 0 400 cm /I Do Q';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /I 4 0 R >> >> /Contents 5 0 R >>',
    Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1240 /Height 800 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`),
      image,
      Buffer.from('\nendstream'),
    ]),
    `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`,
  ];
  const parts = [Buffer.from('%PDF-1.4\n')];
  const offsets: number[] = [];
  let length = parts[0].length;
  objects.forEach((body, i) => {
    offsets.push(length);
    const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(body as Buffer), Buffer.from('\nendobj\n')]);
    parts.push(part);
    length += part.length;
  });
  const xref = offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  parts.push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${xref}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${length}\n%%EOF`));
  return Buffer.concat(parts);
}

describe('OCR', () => {
  it('reads a page without selectable text, keeps rows and positions, and caches the result', async () => {
    const pdf = scannedPdf([
      ['Policy Holder Name', 'Asha Verma'],
      ['Sum Insured (In Rs.)', '750000'],
      ['Plan Type', 'Base'],
    ]);
    const first = await extractPages(pdf, dir);
    expect(first.pages[0]).toContain('Sum Insured (In Rs.)\t750000');
    const word = first.words[1].find((w) => w.str === '750000')!;
    expect(word.box!.x).toBeCloseTo(700 / 1240, 1);
    expect(fs.readdirSync(dir)).toHaveLength(1);

    const started = Date.now();
    expect(await extractPages(pdf, dir)).toEqual(first);
    expect(Date.now() - started).toBeLessThan(1500);

    const structure = parsePages(first.pages, [1]);
    expect(answerFromStructure('What is the sum insured?', structure)?.[0].text).toContain('750000');
    expect(answerFromStructure('What is the annual income of the policy holder?', structure)?.[0].text ?? '').not.toContain('Asha');
  }, 180_000);

  it('accepts a two-part sentence only when each part is supported', () => {
    const sources = [
      { page: 1, text: 'NOVA FABRICATION' },
      { page: 2, text: 'All kinds of fabrication work expert.' },
    ];
    expect(verify('The contractor is NOVA FABRICATION, and they do all kinds of fabrication work.', [], sources)).not.toHaveLength(0);
    expect(verify('The contractor is NOVA FABRICATION, and they offer a five year warranty.', [], sources)).toHaveLength(0);
  });
});

describe('form answers', () => {
  it('rejects a sentence that reverses a yes/no answer', () => {
    const fields = parsePages(['Do you have an active retail policy of New India?\tNo'], [1]).fields;
    const sources = [{ page: 1, text: 'Do you have an active retail policy of New India?\tNo' }];
    expect(contradicts('The holder has an active retail policy of New India.', sources, fields)).toBe(true);
    expect(contradicts('The holder has no active retail policy of New India.', sources, fields)).toBe(false);
  });
});
