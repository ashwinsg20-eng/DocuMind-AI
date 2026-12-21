/** Table-aware page text, label/value fields, and answers read directly from those fields. */
import type { Box, Citation } from '../../shared/types';
import { tokenize } from './text';

export interface Item {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Position as fractions of the page (OCR words only). */
  box?: Box;
}

interface Cell {
  x: number;
  text: string;
}

const NUMBERED = /^\d+[.)]\s/;

function groupRows(items: Item[]) {
  const rows: { y: number; items: Item[] }[] = [];
  for (const item of items.filter((i) => i.str.trim())) {
    const row = rows.find((r) => Math.abs(r.y - item.y) <= Math.max(item.height, 8) * 0.45);
    if (row) row.items.push(item);
    else rows.push({ y: item.y, items: [item] });
  }
  rows.sort((a, b) => b.y - a.y);
  for (const row of rows) row.items.sort((a, b) => a.x - b.x);
  return rows;
}

/** Words in the order layout() writes them. */
export const readingOrder = (items: Item[]) => groupRows(items).flatMap((r) => r.items);

/**
 * Rebuilds rows from positions. Rows are separated by "\n" and cells by "\t".
 * With `wrapped`, a line that continues a cell of a two-column row above is joined to it.
 */
export function layout(items: Item[], wrapped = false): string {
  const rows = groupRows(items);

  // Scanned forms: a column where many cells start, used to split a value that sits close to its label.
  const columns: number[] = [];
  if (wrapped) {
    const starts = rows.flatMap((row) =>
      row.items.filter((w, i) => i > 0 && w.x - (row.items[i - 1].x + row.items[i - 1].width) > w.height * 1.2).map((w) => w.x),
    );
    for (const x of starts) {
      if (!columns.some((c) => Math.abs(c - x) < 4) && starts.filter((s) => Math.abs(s - x) < 4).length >= 4) columns.push(x);
    }
  }

  const table: Cell[][] = rows.map((row) => {
      const cells: (Cell & { end: number })[] = [];
      for (const item of row.items) {
        const text = item.str.replace(/\s+/g, ' ').trim();
        const last = cells.at(-1);
        const gap = last ? item.x - last.end : Infinity;
        // A bullet belongs to its text however far it is set from it.
        const column = last !== undefined && gap > 4 && columns.some((c) => Math.abs(c - item.x) < 3) && Math.abs(last.x - item.x) > 40;
        if (last && !column && (gap <= Math.max(item.height, 8) * 1.2 || /^[▪•●■◦]$/.test(last.text))) {
          last.text += gap > 1 ? ` ${text}` : text;
          last.end = item.x + item.width;
        } else cells.push({ x: item.x, end: item.x + item.width, text });
      }
      return cells;
    });

  if (wrapped) {
    let lastY = 0;
    // A wrapped line sits closer than the next table row does.
    const pitches = table.slice(1).flatMap((row, i) => (row.length === 2 && table[i].length === 2 ? [rows[i].y - rows[i + 1].y] : [])).sort((a, b) => a - b);
    const pitch = pitches[Math.floor(pitches.length / 2)];
    for (let i = 1; i < table.length; i++) {
      const above = table[i - 1];
      const [cell] = table[i];
      lastY ||= rows[i - 1].y;
      const height = Math.max(...rows[i].items.map((w) => w.height));
      const column = table[i].length === 1 && above.length === 2 ? above.find((c) => Math.abs(c.x - cell.x) < 6) : undefined;
      if (column && lastY - rows[i].y < (pitch ? Math.min(pitch * 0.9, height * 2.4) : height * 1.7)) {
        column.text += ` ${cell.text}`;
        lastY = rows[i].y;
        table.splice(i, 1);
        rows.splice(i, 1);
        i--;
      } else lastY = 0;
    }
  }

  // Under a column header, give numbered rows one cell per column so empty columns stay visible.
  for (let i = 0; i < table.length; i++) {
    const header = table[i];
    if (header.length < 3 || header.some((c) => /^[\d.,/₹-]+$/.test(c.text) || c.text.includes(':'))) continue;
    for (let j = i + 1; j < table.length && NUMBERED.test(table[j][0].text) && Math.abs(table[j][0].x - header[0].x) < 20; j++) {
      const aligned = header.map((column) => ({ x: column.x, text: '(blank)' }));
      for (const cell of table[j]) {
        const nearest = header.reduce((best, column, k) => (Math.abs(column.x - cell.x) < Math.abs(header[best].x - cell.x) ? k : best), 0);
        aligned[nearest].text = aligned[nearest].text === '(blank)' ? cell.text : `${aligned[nearest].text} ${cell.text}`;
      }
      table[j] = aligned;
    }
  }
  return table.map((row) => row.map((c) => c.text).join('\t')).join('\n');
}

export interface Field {
  label: string;
  /** null when the document leaves it blank (empty or a dash). */
  value: string | null;
  page: number;
  /** The row as it reads in the PDF, used for citations. */
  row: string;
}

export interface Table {
  columns: string[];
  rows: { cells: string[]; page: number; row: string }[];
}

const BLANK = /^(?:[-–—]+|\(blank\)|n\/?a|nil)?$/i;
const VALUE = /^(?:[-–—]+|n\/?a|nil|(?:₹|rs\.?|inr|\$|€|£)?\s?\d[\d,./: -]*(?:\/-|%)?)$/i;
const clean = (cell: string) => cell.replace(/^[\s▪•●■◦*]+/, '').trim();
const rowText = (cells: string[]) => cells.filter((c) => c !== '(blank)').join(' ');

/** `scanned` lists the OCR pages, whose two-column rows are form fields even without a colon. */
export function parsePages(pages: string[], scanned: number[] = []): { fields: Field[]; tables: Table[] } {
  const fields: Field[] = [];
  const tables: Table[] = [];
  pages.forEach((text, i) => {
    const lines = text.split('\n').map((l) =>
      // Rejoin a label with a ": value" set in its own column.
      l.split('\t').map(clean).filter(Boolean).reduce<string[]>((cells, cell) => {
        if (cell.startsWith(':') && cells.length) cells[cells.length - 1] += ` ${cell}`;
        else cells.push(cell);
        return cells;
      }, []),
    );
    for (let n = 0; n < lines.length; n++) {
      const cells = lines[n];
      const next = lines[n + 1];
      if (cells.length >= 3 && next?.length === cells.length && NUMBERED.test(next[0])) {
        const table: Table = { columns: cells, rows: [] };
        while (lines[n + 1]?.length === cells.length && NUMBERED.test(lines[n + 1][0])) {
          n++;
          table.rows.push({ cells: lines[n], page: i + 1, row: rowText(lines[n]) });
        }
        tables.push(table);
        continue;
      }
      for (let c = 0; c < cells.length; c++) {
        const pair = cells[c].match(/^([^:]{2,40}?)\s*:\s*(.*)$/);
        let label: string;
        let value: string;
        let used = [cells[c]];
        if (pair && /[a-z]/i.test(pair[1])) {
          [, label, value] = pair;
          // "Total amount:" with the value in the next cell of a table.
          const beside = cells[c + 1];
          if (!value && beside && !beside.includes(':') && (cells.length === 2 || VALUE.test(beside))) {
            value = beside;
            used = [cells[c], cells[++c]];
          }
        }
        else if (/[a-z]/i.test(cells[c]) && cells[c].length <= 40 && VALUE.test(cells[c + 1] ?? '\u0000')) {
          label = cells[c];
          value = cells[c + 1];
          used = [cells[c], cells[++c]];
        } else if (scanned.includes(i + 1) && cells.length === 2 && c === 0 && /^[a-z]/i.test(cells[0]) && cells[0].length >= 3 && cells[0].length <= 110 && /^[\p{L}\p{N}(<]/u.test(cells[1])) {
          [label, value] = cells;
          used = [cells[0], cells[++c]];
        } else continue;
        // Nothing at all after the colon is usually a heading ("QUOTATION :"), not an empty field.
        if (!value.trim()) continue;
        fields.push({ label: label.replace(/[\s.:]+$/, ''), value: BLANK.test(value) ? null : value, page: i + 1, row: used.join('\n') });
        // "3 Years | 3" on a scanned form is a table option, not a field.
        if (scanned.includes(i + 1) && /^\d/.test(label)) fields.pop();
      }
    }
  });
  return { fields, tables };
}

/** Words that appear in many labels and so cannot identify one. */
const GENERIC = new Set(['amount', 'paid', 'total', 'name', 'no', 'number', 'detail', 'date', 'cost']);

/** The words that must appear in a sentence for it to be about this field. */
export function labelKeys(label: string): string[] {
  // "(in Rs.)" or "(dd/mm/yyyy)" describe the value; nobody types them in a question.
  const words = tokenize(label.replace(/\([^)]*\)?/g, ' '));
  const distinct = words.filter((w) => !GENERIC.has(w));
  return distinct.length ? distinct : words;
}

const MISSING = /\b(missing|blank|empty|incomplete|not (?:been )?(?:filled|provided|mentioned|specified|given|stated|included))\b/i;

/** Question words that do not change which field is meant. */
const NEUTRAL = /^(quot\w*|document|proposal|proposer|insur\w*|policy|polic|customer|any|balance|amount|value|paid|record\w*|mention\w*|i|s|much|many)$/;

function findFields(question: string, fields: Field[]): Field[] {
  const asked = new Set(tokenize(question));
  let hits = fields.filter((f) => {
    const keys = labelKeys(f.label);
    return keys.length > 0 && keys.every((k) => asked.has(k));
  });
  // "the total (quotation) amount" means the grand total, not a sub-total.
  if (asked.has('total') && !asked.has('sub')) {
    const grand = fields.filter((f) => /grand total|total amount|net (?:total|amount)|amount payable/i.test(f.label));
    if (grand.length) hits = grand;
  }
  // A form's own question ("Hospitalized for the last 3 years ...?") that contains what was asked.
  const specific = [...asked].filter((w) => !NEUTRAL.test(w));
  if (specific.length >= 3) {
    const questions = fields.filter((f) => f.label.includes('?') && specific.every((w) => tokenize(f.label).includes(w)));
    if (questions.length) return questions;
  }
  if (!hits.length) return [];

  // Every telling word of the question must be accounted for, or the field answers something else
  // ("annual income of the proposer" is not "Proposer", "delivery date" is not "Date").
  const covered = new Set(hits.flatMap((f) => tokenize(f.label)));
  const dated = hits.every((f) => labelKeys(f.label).every((k) => GENERIC.has(k)));
  if (specific.some((w) => !covered.has(w) && !(asked.has('total') && w === 'total'))) return [];
  if (dated && [...asked].some((w) => !covered.has(w) && !/^(quot\w*|document|i|s)$/.test(w))) return [];

  const overlap = (f: Field) => tokenize(f.label).filter((w) => asked.has(w)).length;
  const best = Math.max(...hits.map(overlap));
  return hits.filter((f) => overlap(f) === best);
}

/** One line of an extractive answer, with the rows that prove it. */
export interface Line {
  text: string;
  citations: Citation[];
}

const cite = (row: string, page: number): Citation => ({ citedText: row, startPage: page, endPage: page });

const fieldLine = (f: Field): Line => ({
  text: f.value === null ? `**${f.label}:** nothing is recorded (the document shows a dash).` : `**${f.label}:** ${f.value}`,
  citations: [cite(f.row, f.page)],
});

function missingLines(fields: Field[], tables: Table[]): Line[] {
  const lines = fields.filter((f) => f.value === null).map(fieldLine);
  for (const table of tables) {
    const empty = table.columns.filter((_, k) => table.rows.every((r) => BLANK.test(r.cells[k])));
    if (empty.length) {
      lines.push({
        text: `**${empty.join(', ')}:** blank for ${table.rows.length === 1 ? 'the listed item' : `all ${table.rows.length} listed items`}.`,
        citations: table.rows.map((r) => cite(r.row, r.page)),
      });
    }
  }
  return lines;
}

function tableLines(table: Table): Line[] {
  const row = (cells: string[]) => `| ${cells.map((c) => c.replace(/\|/g, '\\|')).join(' | ')} |`;
  return [
    { text: row(table.columns), citations: [] },
    { text: row(table.columns.map(() => '---')), citations: [] },
    ...table.rows.map((r) => ({ text: row(r.cells), citations: [cite(r.row, r.page)] })),
  ];
}

/**
 * Answers a question that the document's own fields or tables settle. Returns null when it needs
 * the model, so this never guesses.
 */
export function answerFromStructure(question: string, { fields, tables }: ReturnType<typeof parsePages>): Line[] | null {
  if (question.split(/\s+/).length > 16 || /\b(why|explain|summar\w*|rewrite|compare|should)\b/i.test(question)) return null;

  if (tables.length && /\b(list|show|table)\b/i.test(question) && /\b(items?|products?|services?|works?)\b/i.test(question)) {
    return tables.flatMap(tableLines);
  }
  if (!/^\s*(what|who|when|how much|has|have|had|is|are|was|were|did|does|do|any)\b/i.test(question)) return null;

  const named = findFields(question, fields);
  if (named.length) {
    const unique = [...new Map(named.map((f) => [`${f.label.toLowerCase()}|${f.value}`, f])).values()];
    return unique.slice(0, 4).map(fieldLine);
  }
  if (MISSING.test(question) && /\b(information|details?|fields?|anything|what|values?)\b/i.test(question)) {
    const lines = missingLines(fields, tables);
    return lines.length
      ? [{ text: 'These fields are left blank in the document:', citations: [] }, ...lines.map((l) => ({ ...l, text: `- ${l.text}` }))]
      : null;
  }
  return null;
}

/** Splits a message that asks several things into separate questions. */
export const splitQuestions = (message: string) =>
  message
    .split(/\n+|(?<=\?)\s+/)
    .map((q) => q.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter(Boolean);
