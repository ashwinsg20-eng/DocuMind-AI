import type { Citation, Segment } from '../../shared/types';

export const pageLabel = (c: Citation) => (c.startPage === c.endPage ? `p. ${c.startPage}` : `pp. ${c.startPage}–${c.endPage}`);

/**
 * Joins answer segments into one Markdown string with numbered citation links, so block
 * structure that spans several segments still renders correctly.
 */
export function toMarkdown(segments: Segment[]) {
  const sources: Citation[] = [];
  const numberOf = (c: Citation) => {
    let i = sources.findIndex((s) => s.documentId === c.documentId && s.startPage === c.startPage && s.citedText === c.citedText);
    if (i === -1) i = sources.push(c) - 1;
    return i + 1;
  };
  let markdown = '';
  for (const segment of segments) {
    const numbers = [...new Set(segment.citations.map(numberOf))];
    const markers = segment.text ? numbers.map((n) => ` [${n}](#cite-${n})`).join('') : '';
    // Keep markers in front of trailing newlines and table pipes.
    const tail = segment.text.match(/[\s|]*$/)![0];
    markdown += segment.text.slice(0, segment.text.length - tail.length) + markers + tail;
  }
  return { markdown, sources };
}
