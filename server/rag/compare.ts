/** Compares the value each document gives. All reasoning happens here, not in the model. */

export interface Found {
  name: string;
  /** The field or thing the value belongs to. */
  label: string;
  value: string;
}

interface Quantity {
  amount: number;
  /** Values compare only within one group. */
  unit: string;
}

const UNITS: [RegExp, string, number][] = [
  [/^(?:percent|%)/i, 'percent', 1],
  [/^(?:seconds?|secs?)\b/i, 'time', 1 / 60],
  [/^(?:minutes?|mins?)\b/i, 'time', 1],
  [/^(?:hours?|hrs?)\b/i, 'time', 60],
  [/^(?:working |business )?days?\b/i, 'time', 1440],
  [/^weeks?\b/i, 'time', 10080],
  // Months and years convert into each other, but not exactly into days.
  [/^months?\b/i, 'months', 1],
  [/^(?:years?|yrs?)\b/i, 'months', 12],
  [/^(?:kg|kilograms?)\b/i, 'weight', 1000],
  [/^(?:g|grams?)\b/i, 'weight', 1],
  [/^(?:km|kilomet(?:er|re)s?)\b/i, 'length', 100000],
  [/^(?:cm|centimet(?:er|re)s?)\b/i, 'length', 1],
  [/^(?:m|met(?:er|re)s?)\b/i, 'length', 100],
];

export function quantity(value: string, label = ''): Quantity | null {
  const match = value.match(/(₹|rs\.?|inr|\$|€|£)?\s*(\d[\d,]*(?:\.\d+)?)\s*(\/-)?\s*(lakhs?|crores?)?\s*([a-z%]+(?: days?)?)?/i);
  // A date or a code is not an amount.
  if (!match || /\d[/:-]\d/.test(value) || /[a-z]\d/i.test(value)) return null;
  const [, currency, digits, rupees, scale, word] = match;
  const amount = Number(digits.replace(/,/g, '')) * (scale ? (/^l/i.test(scale) ? 1e5 : 1e7) : 1);
  const money = currency ?? (rupees || scale ? 'rs' : /\b(rs\.?|rupees|inr)\b|₹/i.exec(`${label} ${word ?? ''}`)?.[0]);
  if (money) return { amount, unit: /\$/.test(money) ? 'USD' : /€/.test(money) ? 'EUR' : /£/.test(money) ? 'GBP' : 'INR' };
  const unit = UNITS.find(([pattern]) => pattern.test(word ?? ''));
  if (unit) return { amount: amount * unit[2], unit: unit[1] };
  const named = label.match(/\bin (kg|centimeters|cm|years|months|days)\b/i)?.[1];
  const implied = named && UNITS.find(([pattern]) => pattern.test(named));
  if (implied) return { amount: amount * implied[2], unit: implied[1] };
  // A bare figure says nothing about what it counts.
  return { amount, unit: /amount|total|fee|cost|price|premium|salary|rent|sum/i.test(label) ? 'amount' : 'number' };
}

const date = (value: string) => {
  const m = value.match(/^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
  return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : null;
};
const words = (value: string) =>
  new Set((value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !/^(?:mr|mrs|ms|dr|shri|smt|the|m|s|pvt|private|ltd|limited)$/.test(w)));

const described = (f: Found) => `${f.name} (${f.label}: ${f.value})`;

/** One sentence about how the values relate, or null when fewer than two were found. */
export function compareValues(found: Found[]): string | null {
  if (found.length < 2) return null;
  const dates = found.map((f) => date(f.value));
  if (dates.every((d) => d !== null)) {
    const sorted = found.map((f, i) => ({ ...f, at: dates[i]! })).sort((a, b) => a.at - b.at);
    const [first, last] = [sorted[0], sorted.at(-1)!];
    if (first.at === last.at) return `the dates are the same (${first.value}).`;
    return `${described(last)} is later than ${described(first)} by ${Math.round((last.at - first.at) / 86_400_000)} days.`;
  }

  const amounts = found.map((f) => quantity(f.value, f.label));
  if (amounts.every((a) => a !== null)) {
    // A plain figure can stand next to money only when its label says it is an amount.
    const units = new Set(amounts.map((a) => (a!.unit === 'INR' ? 'amount' : a!.unit)));
    if (units.size > 1) return `${found.map(described).join(' and ')} are in different units, so they are not compared.`;
    const sorted = found.map((f, i) => ({ ...f, amount: amounts[i]!.amount })).sort((a, b) => b.amount - a.amount);
    const [top, low] = [sorted[0], sorted.at(-1)!];
    if (top.amount === low.amount) return `the values are equal (${top.value}).`;
    const unit = amounts[0]!.unit;
    // Differences are only spelled out for values written in the same base unit.
    const gap = ['time', 'months', 'weight', 'length'].includes(unit) ? '' : ` by ${(top.amount - low.amount).toLocaleString('en-IN')}`;
    return `${described(top)} is higher than ${described(low)}${gap}.`;
  }

  const [first, ...rest] = found.map((f) => words(f.value));
  const overlap = rest.map((other) => [...first].filter((w) => other.has(w)).length / Math.max(first.size, other.size, 1));
  const listed = found.map((f) => `${f.name}: ${f.value}`).join('; ');
  if (overlap.every((o) => o === 1)) return `the same in each document (${found[0].value}).`;
  const contained = rest.every((other) => [...first].every((w) => other.has(w)) || [...other].every((w) => first.has(w)));
  if (contained || overlap.every((o) => o >= 0.6)) return `they appear to match but are written differently (${listed}).`;
  return `they are different (${listed}).`;
}
