/** Turns the model's [n] markers into citations, keeping only those the source text supports. */
import type { Citation } from '../../shared/types';
import { labelKeys, type Field } from './layout';
import { sentences, tokenize, type Chunk } from './text';

const MARKER = /^\[\s*(?:source\s*)?\d+(?:\s*,\s*(?:source\s*)?\d+)*\s*\]$/i;

/**
 * Streams text through while removing citation markers, and reports each finished sentence with
 * the source numbers attached to it. Markers may follow the full stop, so a sentence closes only
 * once the next word begins.
 */
export function markerStream(onText: (text: string) => void, onSentence: (sentence: string, ids: number[]) => void) {
  let sentence = '';
  let ids: number[] = [];
  let marker = '';
  let pending = ''; // whitespace held back until we know what follows it
  let ended = false;

  const close = () => {
    if (sentence.trim()) onSentence(sentence, ids);
    sentence = '';
    ids = [];
    ended = false;
  };
  const write = (text: string) => {
    if (ended) {
      // The break before the next sentence belongs to the finished one.
      onText(pending);
      pending = '';
      close();
    }
    const out = pending + text;
    pending = '';
    sentence += out;
    onText(out);
  };

  return {
    push(delta: string) {
      for (const char of delta) {
        if (marker) {
          marker += char;
          if (char === ']' && MARKER.test(marker)) {
            ids.push(...marker.match(/\d+/g)!.map(Number));
            marker = '';
            pending = '';
          } else if (char === ']' || marker.length > 30 || char === '\n') {
            const literal = marker;
            marker = '';
            write(literal);
          }
        } else if (char === '[') marker = char;
        else if (/\s/.test(char)) {
          const stop = /[.!?]["')*]*$/.test(sentence) && !/(?:^|[\s.(])(?:[A-Z]|Mr|Mrs|Ms|Dr|Rs|St)\.$/.test(sentence);
          if (char === '\n' ? sentence.trim() : stop) ended = true;
          pending += char;
        } else write(char);
      }
    },
    end() {
      if (marker) write(marker);
      marker = '';
      close();
    },
  };
}

const numbers = (text: string) => (text.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ''));

const NEGATIVE = /\b(no|not|none|never|nil|nothing|without|missing|blank|absent|unpaid|unspecified|unknown|neither|nor|cannot)\b|n['’]t\b|\bdash\b/i;
const ABSENT = /\b(missing|blank|absent|unspecified|unknown)\b|\b(?:not|no)\b[^.]{0,30}\b(provided|given|mentioned|specified|stated|available|recorded|listed|included)\b/i;

/** Whether a passage actually negates something. "Quote No. 25" is a number, not a denial. */
const denies = (text: string) => NEGATIVE.test(text.replace(/\bno\s*[.:#]/gi, ''));

const clauses = (sentence: string) => sentence.split(/;|,\s|\s(?:and|but|while|although|however|whereas)\s/i);
const figuresIn = (sentence: string) => numbers(sentence.replace(/^\s*\d+[.)]\s/, ''));

/** Fields a clause talks about. */
const mentioned = (clause: string, fields: Field[]) => {
  const words = new Set(tokenize(clause));
  return fields.filter((f) => {
    const keys = labelKeys(f.label);
    return keys.length > 0 && keys.every((k) => words.has(k));
  });
};

// Capitalised words a model may rightly add that the source need not spell out.
const COMMON = /^(rupees?|indian?|january|february|march|april|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i;

/** A name inside a sentence must be spelled somewhere in the sources; this catches garbled or invented ones. */
function unknownName(sentence: string, sources: Chunk[]) {
  const known = sources.map((s) => s.text).join(' ').toLowerCase();
  const names = [...sentence.matchAll(/(?<=[a-z,;] )[A-Z][a-z]{3,}/g)].map((m) => m[0]);
  return names.some((name) => !COMMON.test(name) && !known.includes(name.toLowerCase()));
}

/**
 * True when a sentence says something the evidence rules out: a figure that is not there, a value
 * attached to the wrong label, a blank field stated as filled (or the reverse), or a "no/not"
 * claim that nothing in the sources backs up.
 */
export function contradicts(sentence: string, sources: Chunk[], fields: Field[]): boolean {
  const available = new Set(sources.flatMap((s) => numbers(s.text)));
  if (!figuresIn(sentence).every((f) => available.has(f)) || unknownName(sentence, sources)) return true;

  // A form's yes/no question must not be restated with the opposite answer.
  const stated = new Set(tokenize(sentence));
  const reversed = fields.some((f) => {
    if (!f.label.includes('?') || !/^(yes|no)$/i.test(f.value ?? '')) return false;
    const asked = tokenize(f.label);
    const shared = asked.filter((w) => stated.has(w)).length;
    return shared >= 3 && shared / asked.length >= 0.6 && NEGATIVE.test(sentence) !== /^no$/i.test(f.value!);
  });
  if (reversed) return true;

  let aboutField = false;
  for (const clause of clauses(sentence)) {
    for (const field of mentioned(clause, fields)) {
      // Only a blank field can back up a "no" or "not" by itself.
      aboutField ||= field.value === null;
      // The same label may appear several times; any agreeing occurrence is enough.
      const same = fields.filter((f) => f.label.toLowerCase() === field.label.toLowerCase());
      const figures = figuresIn(clause);
      const agrees = same.some((f) => {
        if (f.value === null) return NEGATIVE.test(clause) && !figures.length;
        if (ABSENT.test(clause)) return false;
        const actual = numbers(f.value);
        return !figures.length || !actual.length || figures.some((n) => actual.includes(n));
      });
      if (!agrees) return true;
    }
  }

  if (aboutField || !NEGATIVE.test(sentence)) return false;
  // Negation words are not evidence of a shared subject.
  const claim = new Set(tokenize(sentence).filter((w) => !NEGATIVE.test(w)));
  return !sources.some((s) => {
    const support = bestSupport(claim, s);
    return support.score >= 0.5 && denies(support.text);
  });
}

/** "submit"/"submitted", "arbitrated"/"arbitration": one word in different forms. */
function alike(a: string, b: string) {
  if (a === b) return true;
  const short = Math.min(a.length, b.length);
  if (short < 5 || /\d/.test(a + b)) return false;
  let same = 0;
  while (same < short && a[same] === b[same]) same++;
  return same >= Math.max(5, short - 1);
}
const has = (words: Iterable<string>, word: string) => [...words].some((w) => alike(w, word));

const GRAMMAR = /^(?:a|an|the|of|for|to|in|on|at|is|are|was|were|be|do|does|did|can|will|would|should|my|your|our|their|his|her|i|you|we|they|it|and|or|not|no|with|by|from|as|how|what|when|where|who|which|why|much|many|long|far|any|each|per|there)$/;
const plain = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const stem = (word: string) => tokenize(word)[0] ?? word;

/**
 * Whether a passage, however similar, answers something else than was asked: a different kind
 * of the same thing ("missed visit" for "home visit"), no quantity where one was asked for, or a
 * passage that never mentions the thing named. `restated` is the wording the answer puts on the fact.
 */
export function offTopic(question: string, claim: string, cited: string, document: string, restated = claim): boolean {
  if (/^\s*(?:how (?:long|many|much|far)|what (?:is|are) the .*\b(?:fee|cost|charge|price|rate|limit|amount)s?\b)/i.test(question)
    && !/\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|no|none|nil|free|half|twice|once)\b/i.test(claim)) return true;

  // "What is the dress code?" needs evidence that says something about a dress or a code.
  const thing = /^\s*what (?:is|are) (?:the |a |an )?/i;
  if (thing.test(question)) {
    const named = plain(question.replace(thing, '')).filter((w) => !GRAMMAR.test(w)).map(stem);
    const evidence = tokenize(cited);
    if (cited && named.length && !named.some((w) => has(evidence, w))) return true;
  }

  const used = tokenize(restated);
  const known = new Set(tokenize(document));
  const asked = plain(question);
  const passage = plain(cited);
  return asked.some((modifier, i) => {
    const head = asked[i + 1];
    // Only when the answer pins the asked-for word onto a passage about something else.
    if (!head || GRAMMAR.test(modifier) || GRAMMAR.test(head) || has(known, stem(modifier)) || !has(used, stem(modifier))) return false;
    return passage.some((word, k) => {
      const before = passage[k - 1];
      return k > 0 && alike(stem(word), stem(head)) && !GRAMMAR.test(before) && !/^\d+$/.test(before) && !alike(stem(before), stem(modifier));
    });
  });
}

/** The one or two adjacent source sentences that share the most words with the claim. */
function bestSupport(claim: Set<string>, chunk: Chunk) {
  const parts = sentences(chunk.text);
  // A short first line is a heading: it says what the lines under it are about.
  const heading = parts[0] && parts[0].length <= 60 ? tokenize(parts[0]) : [];
  let best = { score: 0, rank: 0, text: '' };
  for (let i = 0; i < parts.length; i++) {
    for (const size of [1, 2]) {
      const text = parts.slice(i, i + size).join('\n');
      const words = new Set(tokenize(text));
      const own = [...claim].filter((w) => has(words, w)).length;
      // The heading only adds to a line that already shares something with the claim.
      const titled = own ? [...claim].filter((w) => !has(words, w) && has(heading, w)).length : 0;
      const score = (own + titled) / claim.size;
      // Longer windows must earn their place; the penalty only picks between windows.
      const rank = score - (size - 1) * 0.05;
      if (rank > best.rank) best = { score, rank, text };
    }
  }
  return best;
}

/**
 * A citation is kept when one passage shares most of the sentence's words and every number in the
 * sentence appears in that source. The quoted text is always copied from the PDF, never from the model.
 */
export function verify(sentence: string, ids: number[], sources: Chunk[]): Citation[] {
  const whole = support(sentence, ids, sources);
  if (whole.length) return whole;
  const parts = sentence.split(/;\s|,\s(?:and|but|while)\s/i);
  if (parts.length < 2) return [];
  const each = parts.map((part) => support(part, ids, sources));
  return each.every((found) => found.length) ? each.flat() : [];
}

function support(sentence: string, ids: number[], sources: Chunk[]): Citation[] {
  const claim = new Set(tokenize(sentence.replace(/^\s*(?:[-*#>]|\d+\.)\s*/, '')));
  if (claim.size < 3) return [];
  const figures = figuresIn(sentence);
  const negative = NEGATIVE.test(sentence);
  const check = (chunk: Chunk, threshold: number) => {
    const support = bestSupport(claim, chunk);
    // Figures must sit in the quoted passage itself, and a denial needs a passage that denies.
    const quoted = new Set(numbers(support.text));
    if (!figures.every((f) => quoted.has(f)) || (negative && !denies(support.text) && !/\s[-–—]\s|\s[-–—]$|\(blank\)/m.test(support.text))) return null;
    return support.score >= threshold ? { ...support, page: chunk.page } : null;
  };

  let found = [...new Set(ids)].flatMap((id) => (sources[id - 1] ? (check(sources[id - 1], 0.45) ?? []) : []));
  if (!found.length) {
    // The model cited nothing usable: look for support ourselves, with a stricter bar.
    const [top] = sources.flatMap((s) => check(s, 0.6) ?? []).sort((a, b) => b.score - a.score);
    found = top ? [top] : [];
  }
  return found.map((f) => ({ citedText: f.text.replace(/\(blank\)/g, '').split(/\t| \| |\n/).map((p) => p.trim()).filter(Boolean).join('\n'), startPage: f.page, endPage: f.page }));
}
