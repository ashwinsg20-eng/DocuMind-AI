import { describe, expect, it } from 'vitest';
import { perDocument } from '../server/rag/engine';
import { toMarkdown } from '../src/lib/answer';

const names = ['quote.pdf', 'policy.pdf'];

describe('questions about several documents', () => {
  it('turns a cross-document question into one to ask of each', () => {
    expect(perDocument('Give a combined summary of these documents', names)).toBe('Summarize this document.');
    expect(perDocument('Compare these documents', names)).toBe('Summarize this document.');
    expect(perDocument('Compare the total amount in both documents', names)).toBe('What is the total amount?');
    expect(perDocument('Which document has the higher total amount?', names)).toBe('What is the total amount?');
    expect(perDocument('What is the date in quote and policy?', names)).toBe('What is the date?');
  });

  it('keeps identical passages of different documents as separate sources', () => {
    const at = (documentId: string) => ({ text: 'Total 10.', citations: [{ citedText: 'Total 10', startPage: 1, endPage: 1, documentId }] });
    expect(toMarkdown([at('a'), at('b')]).sources.map((s) => s.documentId)).toEqual(['a', 'b']);
  });
});
