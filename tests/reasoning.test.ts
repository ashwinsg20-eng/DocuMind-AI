import { describe, expect, it } from 'vitest';
import { compareValues, quantity } from '../server/rag/compare';
import { offTopic, verify } from '../server/rag/ground';

const found = (a: string, b: string, label = 'Total amount') => [
  { name: 'a.pdf', label, value: a },
  { name: 'b.pdf', label, value: b },
];

describe('comparisons', () => {
  it('converts compatible units and refuses incompatible ones', () => {
    expect(compareValues(found('2 weeks', '10 days', 'Notice'))).toContain('a.pdf (Notice: 2 weeks) is higher than b.pdf');
    expect(compareValues(found('1 year', '12 months', 'Term'))).toContain('equal');
    expect(compareValues(found('Rs. 1.5 lakh', '90,000/-'))).toContain('by 60,000');
    expect(compareValues(found('30 days', 'Rs. 500', 'Limit'))).toContain('different units');
    expect(compareValues(found('$ 500', 'Rs. 500'))).toContain('different units');
    expect(quantity('NW-HF-2026-018')).toBeNull();
  });

  it('compares dates and names', () => {
    expect(compareValues(found('12/10/2026', '10/12/2026', 'Date'))).toContain('b.pdf (Date: 10/12/2026) is later');
    expect(compareValues(found('Mrs. Asha Verma', 'ASHA VERMA', 'Name'))).toContain('the same');
    expect(compareValues(found('Asha Verma', 'Asha K Verma', 'Name'))).toContain('appear to match');
    expect(compareValues(found('Asha Verma', 'Ravi Nair', 'Name'))).toContain('different');
    expect(compareValues([found('1', '2')[0]])).toBeNull();
  });
});

describe('semantic checks', () => {
  const gym = 'The deposit for a locker is Rs. 500.\nTowels are free for members.';

  it('rejects an answer about another kind of the same thing, or one without the asked quantity', () => {
    expect(offTopic('What is the parking deposit for a car?', 'The deposit is Rs. 500.', gym, gym)).toBe(false);
    expect(offTopic('When is the towel deposit due?', 'The towel deposit is Rs. 500.', 'The locker deposit is Rs. 500.', gym)).toBe(false);
    expect(offTopic('How much is the helmet deposit?', 'The helmet deposit is Rs. 500.', 'The locker deposit is Rs. 500.', gym)).toBe(true);
    expect(offTopic('How long are lockers held?', 'Lockers are held at the desk.', gym, gym)).toBe(true);
  });

  it('matches word forms and page headings without accepting other figures', () => {
    const sources = [{ page: 1, text: 'Travel costs\nReports must be submitted within 30 days.' }];
    expect(verify('You submit the report of travel costs within 30 days.', [], sources)).toHaveLength(1);
    expect(verify('You submit the report of travel costs within 60 days.', [], sources)).toHaveLength(0);
  });
});

describe('named things', () => {
  it('needs evidence that mentions the thing, but accepts a synonym the answer does not put in its place', () => {
    const doc = 'The office opens at nine.\nEither side may end the agreement.';
    expect(offTopic('What is the uniform policy?', 'The office opens at nine.', 'The office opens at nine.', doc)).toBe(true);
    expect(offTopic('When can the contract end?', 'Either side may end the agreement.', 'Either side may end the agreement.', doc)).toBe(false);
  });
});
