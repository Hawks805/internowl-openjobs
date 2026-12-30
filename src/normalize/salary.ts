import type { Salary, SalaryInput, SalaryPeriod } from '../types.js';
import { asNumber } from '../utils/text.js';
import type { CurrencyOptions } from './currency.js';
import { CURRENCY_CODES, detectCurrency, normalizeCurrencyCode } from './currency.js';

export interface SalaryOptions extends CurrencyOptions {
  /**
   * When the text names no pay period, guess one from the size of the amount
   * (500 or less: hourly; 10,000 or more: yearly). Default true.
   */
  inferPeriod?: boolean;
}

const PERIOD_PATTERNS: ReadonlyArray<[RegExp, SalaryPeriod]> = [
  [/\b(?:hour|hourly|hr|hrs)\b|\/\s?h\b|\bp\.?h\.?(?=\s|$)/i, 'hour'],
  [/\b(?:day|daily)\b|\/\s?d\b/i, 'day'],
  [/\b(?:week|weekly|wk)\b|\/\s?w\b/i, 'week'],
  [/\b(?:month|monthly|mo|mth)\b|\/\s?m\b/i, 'month'],
  [/\b(?:year|yearly|annual|annually|annum|yr|lpa)\b|\/\s?y\b|\bp\.?a\.?(?=\s|$)/i, 'year'],
];

const UNSUPPORTED_CYCLE = /\b(?:bi[- ]?weekly|fortnight(?:ly)?|semi[- ]?monthly|bi[- ]?monthly)\b/i;

/** Salary strings are short; anything longer is cut before pattern matching. */
const MAX_SALARY_TEXT = 400;

/** The period word that appears first in `text` at or after `from`. */
function findPeriod(text: string, from: number): SalaryPeriod | null {
  const tail = from > 0 ? text.slice(from) : text;
  let best: SalaryPeriod | null = null;
  let bestIndex = Infinity;
  for (const [pattern, period] of PERIOD_PATTERNS) {
    const match = pattern.exec(tail);
    if (match && match.index < bestIndex) {
      best = period;
      bestIndex = match.index;
    }
  }
  return best;
}

/**
 * Maps any period-like value to a {@link SalaryPeriod}: schema.org `YEAR`,
 * Lever `per-year-salary`, Ashby `1 YEAR`, or prose such as `per hour`.
 * Periods with no equivalent (biweekly, semi-monthly) return null.
 */
export function normalizePeriod(value: unknown): SalaryPeriod | null {
  if (typeof value !== 'string') return null;
  const text = value.slice(0, MAX_SALARY_TEXT).replace(/[-_]+/g, ' ');
  if (UNSUPPORTED_CYCLE.test(text)) return null;
  return findPeriod(text, 0);
}

/**
 * Guesses a pay period from the size of an amount in major units: 500 or less
 * is hourly, 10,000 or more is yearly, anything between is left undecided.
 */
export function inferPeriod(amount: number): SalaryPeriod | null {
  if (amount > 0 && amount <= 500) return 'hour';
  if (amount >= 10_000) return 'year';
  return null;
}

interface Amount {
  value: number;
  /** 1 when the amount had no suffix, otherwise 1,000, 100,000 or 1,000,000. */
  multiplier: number;
  /** Set for "18.125", which is 18,125 in Europe but 18.125 as an hourly rate. */
  decimalReading: number | null;
  index: number;
  end: number;
}

const MULTIPLIERS: ReadonlyMap<string, number> = new Map([
  ['k', 1_000],
  ['thousand', 1_000],
  ['m', 1_000_000],
  ['mm', 1_000_000],
  ['million', 1_000_000],
  ['lpa', 100_000],
  ['lakh', 100_000],
  ['lakhs', 100_000],
  ['lac', 100_000],
  ['lacs', 100_000],
]);

// Not preceded by a letter or digit, so "W2", "L4" and "FY2026" are not amounts.
// Then Indian 12,00,000 grouping; 1,234 / 1.234 / 1 234 / 1'234 thousands
// groups; or a plain run of digits; an optional decimal part; and an optional
// k / m / thousand / million / lakh suffix.
const AMOUNT_RE =
  /(?<![A-Za-z\d])(?<!\d[.,])(\d{1,2}(?:,\d{2})+,\d{3}|\d{1,3}(?:[,.\u00a0\u202f '\u2019]\d{3})+|\d+)(?:([.,])(\d{1,2}))?(?!\d)\s?(k|mm|m|thousand|million|lpa|lakhs?|lacs?)?(?![a-z])/gi;

function readAmounts(text: string): Amount[] {
  const amounts: Amount[] = [];
  for (const match of text.matchAll(AMOUNT_RE)) {
    const whole = match[1]!.replace(/[^\d]/g, '');
    let value = Number(whole);
    if (match[3] !== undefined) value += Number(`0.${match[3]}`);
    const suffix = (match[4] ?? '').toLowerCase();
    const multiplier = MULTIPLIERS.get(suffix) ?? 1;
    value *= multiplier;
    if (!Number.isFinite(value)) continue;
    const decimalReading =
      multiplier === 1 && match[3] === undefined && /^\d{1,3}\.\d{3}$/.test(match[1]!)
        ? Number(match[1])
        : null;
    amounts.push({
      value,
      multiplier,
      decimalReading,
      index: match.index,
      end: match.index + match[0].length,
    });
  }
  return amounts;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

const CODE_ALTERNATION = CURRENCY_CODES.join('|');
const CODE_BEFORE_DIGIT = new RegExp(`(?<![A-Za-z])(${CODE_ALTERNATION})(?=\\d)`, 'g');
const DIGIT_BEFORE_WORD = new RegExp(
  `(\\d)(?=(?:${CODE_ALTERNATION})(?![A-Za-z])|(?:hr|hrs|hour|hourly|yr|year|mo|month|wk|week|day)(?![A-Za-z]))`,
  'g',
);
const RANGE_CONNECTOR = /[-–—]|\b(?:to|and|through|thru)\b/i;

/** True when two neighbouring amounts are written as the ends of one range. */
function isRange(text: string, first: Amount, second: Amount): boolean {
  const between = text.slice(first.end, second.index);
  if (between.length > 30 || /[;()+]/.test(between)) return false;
  return RANGE_CONNECTOR.test(between);
}

function hasCurrencyMarker(text: string, amount: Amount): boolean {
  if (/[$€£¥₹₩₪₽₺₴₫฿₱₦]\s?$/.test(text.slice(Math.max(0, amount.index - 2), amount.index))) {
    return true;
  }
  const around =
    text.slice(Math.max(0, amount.index - 5), amount.index) +
    ' ' +
    text.slice(amount.end, amount.end + 5);
  return detectCurrency(around, { defaultDollarCurrency: null }) !== null;
}

/**
 * Reads a pay range out of a short salary string such as `$50,000 - $70,000`,
 * `€45k–55k per year`, `$25/hr`, `Up to £80,000` or `From 60000 CAD annually`.
 *
 * Two numbers form a range only when a dash, "to" or "and" joins them, so the
 * "2" in `$65,000 per year (2 openings)` is ignored. A bare small number with
 * no currency and no pay period (`7-8 figures`) is not treated as pay.
 * Returns null when the text has no usable amount.
 */
export function parseSalary(text: unknown, options: SalaryOptions = {}): Salary | null {
  if (typeof text !== 'string') return null;
  const raw = text.trim().slice(0, MAX_SALARY_TEXT);
  if (raw === '') return null;

  // Retirement plans, working hours and percentages are not pay amounts.
  const cleaned = raw
    .replace(/\b401\s?\(?k\)?/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s?%/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s?(?:hours?|hrs?)\s?(?:(?:per|a|each|\/)\s?week|weekly)\b/gi, ' ')
    // "USD50000", "50000USD" and "$25hr" are written without a space.
    .replace(CODE_BEFORE_DIGIT, '$1 ')
    .replace(DIGIT_BEFORE_WORD, '$1 ');

  const amounts = readAmounts(cleaned).filter((amount) => amount.value > 0);
  if (amounts.length === 0) return null;

  let low: Amount | null = null;
  let lowValue = 0;
  let high: Amount | null = null;
  for (let i = 0; i + 1 < amounts.length; i++) {
    const first = amounts[i]!;
    const second = amounts[i + 1]!;
    if (!isRange(cleaned, first, second)) continue;
    // "50-70k": the suffix on the second number applies to the first as well.
    const firstValue =
      second.multiplier > 1 && first.multiplier === 1 && first.value < 1000
        ? first.value * second.multiplier
        : first.value;
    // "Grade 7 - $45,000" is not a range from 7 to 45,000.
    const ratio = Math.max(firstValue, second.value) / Math.min(firstValue, second.value);
    // Two clearly monetary amounts are a range however wide it is.
    const bothMoney =
      (firstValue >= 1000 && second.value >= 1000) ||
      (hasCurrencyMarker(cleaned, first) && hasCurrencyMarker(cleaned, second));
    if (ratio > 10 && !bothMoney) continue;
    low = first;
    lowValue = firstValue;
    high = second;
    break;
  }

  if (low === null) {
    low = amounts.find((amount) => hasCurrencyMarker(cleaned, amount)) ?? amounts[0]!;
    lowValue = low.value;
  }
  const last = high ?? low;

  // "$3,000 bi-weekly" has a pay cycle this library cannot express; leaving
  // the period empty is better than calling it weekly.
  const unsupportedCycle = UNSUPPORTED_CYCLE.test(cleaned);
  const statedPeriod = unsupportedCycle
    ? null
    : (findPeriod(cleaned, last.end) ?? normalizePeriod(cleaned));
  let highValue = high ? high.value : null;
  if (statedPeriod === 'hour') {
    // "$18.125/hour" is eighteen dollars, not eighteen thousand.
    if (low.decimalReading !== null) lowValue = low.decimalReading;
    if (high && high.decimalReading !== null) highValue = high.decimalReading;
  }

  let min: number | null;
  let max: number | null;
  if (highValue !== null) {
    min = Math.min(lowValue, highValue);
    max = Math.max(lowValue, highValue);
  } else if (/\b(?:up to|maximum|max\.?|as much as|no more than)\b/i.test(cleaned)) {
    min = null;
    max = lowValue;
  } else if (
    /\b(?:from|starting(?: at| from)?|starts at|minimum|min\.?|at least)\b/i.test(cleaned) ||
    cleaned.slice(low.end).trimStart().startsWith('+')
  ) {
    min = lowValue;
    max = null;
  } else {
    min = lowValue;
    max = lowValue;
  }

  const currency = detectCurrency(raw, options);
  const top = max ?? min ?? 0;
  // A small bare number with nothing saying it is money is not a salary.
  if (statedPeriod === null && top < 1000 && detectCurrency(raw) === null) return null;

  let period = statedPeriod;
  if (period === null && !unsupportedCycle && options.inferPeriod !== false) {
    period = inferPeriod(top);
  }

  return {
    min: min === null ? null : round(min),
    max: max === null ? null : round(max),
    currency,
    period,
    raw,
  };
}

/**
 * Normalizes a structured salary (as Lever, Ashby, Greenhouse pay ranges and
 * schema.org `baseSalary` provide) into a {@link Salary}. Returns null when it
 * holds no amount.
 */
export function normalizeSalary(input: SalaryInput | null | undefined): Salary | null {
  if (!input) return null;
  const divisor = input.minorUnits ? 100 : 1;
  let min = asNumber(input.min);
  let max = asNumber(input.max);
  if (min !== null && min < 0) min = null;
  if (max !== null && max < 0) max = null;
  if ((min === null || min === 0) && (max === null || max === 0)) return null;
  if (min !== null && max !== null && min > max) [min, max] = [max, min];
  return {
    min: min === null ? null : round(min / divisor),
    max: max === null ? null : round(max / divisor),
    currency: normalizeCurrencyCode(input.currency),
    period: normalizePeriod(input.period),
  };
}

// A currency marker directly before an amount, or an amount directly before a
// code. Every repetition is bounded so that matching stays linear in the text.
const NUMBER = '\\d[\\d,.]{0,14}\\s?[kKmM]?';
const MONEY = `(?:(?:(?<![A-Za-z])(?:US|CA|AU|NZ|HK|SG|C|A|R))?[$€£¥₹₩]\\s?${NUMBER}(?![a-zA-Z])|(?<![\\d,.])${NUMBER}\\s?(?:USD|EUR|GBP|CAD|AUD|CHF|INR|JPY|SGD|NZD)\\b)`;
const PERIOD_WORDS =
  '(?:(?:per|an?|\\/)\\s?(?:hour|hr|day|week|month|year|annum|yr)|hourly|annually|annual|yearly|monthly|weekly|p\\.a\\.)';
const TEXT_RANGE_RE = new RegExp(
  `(${MONEY}|(?<![\\d,.$€£¥₹₩])${NUMBER}(?=\\s{0,3}(?:-|–|—|to)\\s{0,3}${NUMBER}\\s?(?:USD|EUR|GBP|CAD|AUD|CHF|INR|JPY|SGD|NZD)\\b))\\s{0,3}(?:-|–|—|to|and)\\s{0,3}(${MONEY}|(?<![\\d,.])${NUMBER}(?![a-zA-Z\\d]))(\\s{0,2}(?:USD|EUR|GBP|CAD|AUD)\\b)?(\\s{0,3}${PERIOD_WORDS})?`,
  'g',
);
const TEXT_SINGLE_RE = new RegExp(`(${MONEY})\\s{0,3}(${PERIOD_WORDS})`, 'g');
const PAY_CONTEXT_RE =
  /\b(?:salary|salaries|compensation|pay|pays|paying|paid|base|wage|wages|stipend|earn|earnings|ote|rate|range)\b/i;
const NOT_PAY_AFTER_RE =
  /^(?:\s(?!and\b|plus\b|with\b)[\w-]{1,20}){0,3}\s(?:budget|budgets|revenue|bonus|bonuses|reimbursement|tuition|match|matching|funding|allowance|quota|housing|travel|relocation|sign-?on|signing|in sales|ARR|portfolio|pipeline)\b/i;
const NOT_PAY_BEFORE_RE =
  /\b(?:budget|revenue|bonus|reimbursement|tuition|funding|allowance|quota|raised|portfolio)\b[^.\n]{0,30}$/i;
const PERIOD_WORDS_RE = new RegExp(PERIOD_WORDS, 'i');

function plausible(salary: Salary): boolean {
  const top = salary.max ?? salary.min ?? 0;
  const bottom = salary.min ?? salary.max ?? 0;
  switch (salary.period) {
    case 'hour':
      return bottom >= 5 && top <= 1_000;
    case 'day':
      return bottom >= 40 && top <= 10_000;
    case 'week':
      return bottom >= 200 && top <= 50_000;
    case 'month':
      return bottom >= 500 && top <= 200_000;
    case 'year':
      return bottom >= 8_000 && top <= 5_000_000;
    default:
      return false;
  }
}

/**
 * Looks for a pay range inside long free text such as a job description. It is
 * deliberately conservative: it only accepts a currency-marked range, or a
 * currency-marked amount followed by a pay period; it skips figures described
 * as a budget, revenue, bonus, stipend for housing or similar; and it discards
 * amounts that are implausible as pay. Returns the first match or null.
 */
export function findSalaryInText(text: unknown, options: SalaryOptions = {}): Salary | null {
  if (typeof text !== 'string' || text === '') return null;
  for (const pattern of [TEXT_RANGE_RE, TEXT_SINGLE_RE]) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const before = text.slice(Math.max(0, match.index - 120), match.index);
      const after = text.slice(match.index + match[0].length, match.index + match[0].length + 60);
      if (NOT_PAY_AFTER_RE.test(after) || NOT_PAY_BEFORE_RE.test(before)) continue;
      // A range with no stated period must sit near a pay word, otherwise
      // "$5M to $8M in funding" style sentences would be read as salaries.
      if (!PERIOD_WORDS_RE.test(match[0]) && !PAY_CONTEXT_RE.test(before)) continue;
      const salary = parseSalary(match[0], options);
      if (salary && salary.currency && plausible(salary)) return salary;
    }
  }
  return null;
}

export interface AnnualizeOptions {
  hoursPerWeek?: number;
  weeksPerYear?: number;
  daysPerWeek?: number;
}

/** Converts a salary of any period to a yearly range, for comparison. */
export function annualizeSalary(
  salary: Salary,
  options: AnnualizeOptions = {},
): { min: number | null; max: number | null } | null {
  if (salary.period === null) return null;
  const weeks = options.weeksPerYear ?? 52;
  const factor: Record<SalaryPeriod, number> = {
    hour: (options.hoursPerWeek ?? 40) * weeks,
    day: (options.daysPerWeek ?? 5) * weeks,
    week: weeks,
    month: 12,
    year: 1,
  };
  const scale = factor[salary.period];
  return {
    min: salary.min === null ? null : round(salary.min * scale),
    max: salary.max === null ? null : round(salary.max * scale),
  };
}
