import { describe, expect, it } from 'vitest';
import type { StreamEvent } from '../shared/types';
import { toMarkdown } from '../src/lib/answer';
import { readEvents } from '../src/lib/api';
import { findAll, findPassage, indexItems, itemRanges } from '../src/lib/match';

describe('passage matching', () => {
  const items = ['Revenue grew by 12% in the ﬁrst', ' quarter. Costs stayed flat', 'through-', 'out the year.'];
  const index = indexItems(items);

  it('matches across items despite line breaks, hyphenation and ligatures', () => {
    const [span] = findPassage(index.text, 'Costs stayed flat throughout the year.');
    const ranges = itemRanges(index, span);
    expect(ranges.map((r) => r.item)).toEqual([1, 2, 3]);
    expect(items[1].slice(ranges[0].from, ranges[0].to)).toBe('Costs stayed flat');
    expect(findAll(index.text, 'first quarter')).toHaveLength(1);
  });

  it('falls back to sentences when a citation runs past the page', () => {
    const spans = findPassage(index.text, 'Costs stayed flat throughout the year. This sentence is on the next page.');
    expect(spans).toHaveLength(1);
  });

  it('returns nothing for absent or empty text', () => {
    expect(findPassage(index.text, 'Nothing like this appears anywhere.')).toEqual([]);
    expect(findAll(index.text, '   ')).toEqual([]);
  });
});

describe('answer markdown', () => {
  const cite = (page: number, citedText: string) => ({ startPage: page, endPage: page, citedText });

  it('numbers citations once each and keeps markers inside their block', () => {
    const { markdown, sources } = toMarkdown([
      { text: 'First claim.\n\n', citations: [cite(1, 'a')] },
      { text: 'Second claim', citations: [cite(2, 'b'), cite(1, 'a')] },
    ]);
    expect(markdown).toBe('First claim. [1](#cite-1)\n\nSecond claim [2](#cite-2) [1](#cite-1)');
    expect(sources).toHaveLength(2);
  });
});

describe('event stream parsing', () => {
  it('emits complete events and keeps the unfinished remainder', () => {
    const seen: StreamEvent[] = [];
    const rest = readEvents('data: {"type":"segment"}\n\ndata: {"type":"te', (e) => seen.push(e));
    expect(seen).toEqual([{ type: 'segment' }]);
    readEvents(`${rest}xt","text":"hi"}\n\n`, (e) => seen.push(e));
    expect(seen[1]).toEqual({ type: 'text', text: 'hi' });
  });
});
