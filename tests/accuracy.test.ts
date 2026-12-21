/** Regressions: a dash for the advance and a pending amount were read the wrong way round. */
import { describe, expect, it } from 'vitest';
import { contradicts, markerStream, verify } from '../server/rag/ground';
import { answerFromStructure, layout, parsePages, splitQuestions, type Item } from '../server/rag/layout';

const at = (x: number, y: number, str: string, width = str.length * 6): Item => ({ str, x, y, width, height: 12 });

// A made-up quotation. Content-stream order is deliberately shuffled.
const page = layout([
  at(507, 269, '12,500/-', 42), at(303, 658, 'Customer Name :', 86), at(392, 658, 'Acme School.', 70),
  at(42, 377, 'PRODUCT NAME', 81), at(294, 377, 'QTY PER Sq.f', 67), at(389, 377, 'RATE PER Sq.f', 72), at(482, 377, 'TOTAL COST', 59),
  at(42, 359, '1.', 9), at(54, 359, 'Steel shelf', 60), at(42, 341, '2.', 9), at(54, 341, 'Corner bracket', 82),
  at(60, 280, '▪', 5), at(78, 280, 'Advance Paid', 65), at(186, 280, '-', 4),
  at(60, 262, '▪', 5), at(80, 262, 'Pending amount', 80), at(219, 262, '12,500/-', 42),
  at(389, 287, 'TAX', 18), at(407, 287, '.', 3), at(474, 287, '-', 4),
  at(389, 269, 'GRAND TOTAL', 69), at(458, 269, '.', 3),
]);
const structure = parsePages([page]);
const sources = [{ page: 1, text: page.replace(/\t/g, ' | ') }];
const answer = (q: string) => answerFromStructure(q, structure)?.map((l) => l.text).join('\n');

describe('table-aware extraction', () => {
  it('keeps each label with its own value and shows empty columns', () => {
    expect(page).toContain('▪ Advance Paid\t-');
    expect(page).toContain('▪ Pending amount\t12,500/-');
    expect(page).toContain('1. Steel shelf\t(blank)\t(blank)\t(blank)');
    const values = Object.fromEntries(structure.fields.map((f) => [f.label, f.value]));
    expect(values).toMatchObject({ 'Advance Paid': null, 'Pending amount': '12,500/-', TAX: null, 'GRAND TOTAL': '12,500/-', 'Customer Name': 'Acme School.' });
    expect(structure.tables[0].rows).toHaveLength(2);
  });
});

describe('answers read from fields', () => {
  it('does not claim an advance was paid', () => {
    expect(answer('Has the customer paid any advance?')).toBe('**Advance Paid:** nothing is recorded (the document shows a dash).');
  });

  it('reports the pending amount instead of calling it missing', () => {
    expect(answer('What is the pending amount?')).toBe('**Pending amount:** 12,500/-');
    const missing = answer('What information is missing from this quotation?')!;
    expect(missing).toContain('Advance Paid');
    expect(missing).toContain('TAX');
    expect(missing).toContain('QTY PER Sq.f, RATE PER Sq.f, TOTAL COST');
    expect(missing).not.toContain('Pending amount');
    expect(missing).not.toContain('GRAND TOTAL');
  });

  it('handles the total, the customer and a compound message', () => {
    expect(answer('What is the total quotation amount?')).toBe('**GRAND TOTAL:** 12,500/-');
    expect(answer("What is the customer's name?")).toBe('**Customer Name:** Acme School.');
    expect(splitQuestions('- What is the total?\n- Has the customer paid any advance?')).toHaveLength(2);
    expect(answer('Why is the pending amount so high?')).toBeUndefined();
  });
});

describe('claim validation', () => {
  const rejects = (claim: string) => contradicts(claim, sources, structure.fields);

  it.each([
    'The customer has paid in advance.',
    'The information missing from this quotation is the pending amount.',
    'The pending amount is not provided.',
    'An advance of 12,500 was paid.',
    'The advance paid is 12,500/-.',
    'The grand total is 15,000/-.',
    'The customer has no outstanding balance.',
  ])('rejects "%s"', (claim) => expect(rejects(claim)).toBe(true));

  it.each([
    'No advance has been paid.',
    'The pending amount is 12,500/-.',
    'The advance is blank, but the pending amount is 12,500/-.',
    'The quotation includes a steel shelf.',
  ])('accepts "%s"', (claim) => expect(rejects(claim)).toBe(false));

  it('does not cite word overlap that states the opposite', () => {
    const text = [{ page: 1, text: 'The supplier delivered the steel frames on schedule.' }];
    expect(verify('The supplier never delivered the steel frames on schedule.', [1], text)).toEqual([]);
    expect(verify('The supplier delivered the steel frames on schedule.', [1], text)).toHaveLength(1);
  });
});

describe('end-to-end regressions', () => {
  const dated = parsePages([layout([at(77, 620, 'Date', 23), at(134, 620, ': 12/10/2026', 67)])]);
  const ask = (q: string) => answerFromStructure(q, dated)?.map((l) => l.text).join();

  it('reads a value set apart from its label, without answering other kinds of date', () => {
    expect(ask('What is the date of this quotation?')).toBe('**Date:** 12/10/2026');
    expect(ask('What is the delivery date?')).toBeUndefined();
  });

  it('reads a value in the cell after a label that ends in a colon', () => {
    const { fields } = parsePages(['Total amount:\tRs. 48,500\nDelivery period:\t21 days\nQUOTATION :']);
    expect(fields.map((f) => [f.label, f.value])).toEqual([['Total amount', 'Rs. 48,500'], ['Delivery period', '21 days']]);
  });

  it('does not end a sentence at an initial', () => {
    const seen: string[] = [];
    const stream = markerStream(() => {}, (s) => seen.push(s.trim()));
    stream.push('It is signed by Rahul K. Mehta. Thanks.');
    stream.end();
    expect(seen).toEqual(['It is signed by Rahul K. Mehta.', 'Thanks.']);
  });

  it('keeps row breaks in quotes so separated text can still be highlighted', () => {
    const [citation] = verify('Nova Fabrication does all kinds of fabrication work.', [1], [
      { page: 1, text: 'NOVA FABRICATION\nFABRICATION\tAll Kinds Of Fabrication Work Expert' },
    ]);
    expect(citation.citedText.split('\n')).toContain('All Kinds Of Fabrication Work Expert');
  });
});

describe('name fidelity', () => {
  const text = [{ page: 1, text: 'Office at Lakeview Colony, Marigold pada, Nashik.' }];
  it('rejects a misspelled name and accepts the real one', () => {
    expect(contradicts('The office is in Lakeview Colony, Marigould, Nashik.', text, [])).toBe(true);
    expect(contradicts('The office is in Lakeview Colony, Marigold, Nashik.', text, [])).toBe(false);
  });
});
