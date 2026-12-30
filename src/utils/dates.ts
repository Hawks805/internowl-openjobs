export interface DateOptions {
  /** Read `03/04/2026` as 3 April instead of March 4. Default false. */
  dayFirst?: boolean;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const MIN_YEAR = 1990;
const MAX_YEAR = 2100;

/** Matches a month name; exported for the expiration detector. */
export const MONTH_PATTERN =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

function build(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
  offsetMinutes = 0,
): string | null {
  if (year < MIN_YEAR || year > MAX_YEAR) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 24 || minute > 59 || second > 60) return null;
  const utc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const probe = new Date(Date.UTC(year, month - 1, day));
  // Reject dates the calendar does not have, such as 30 February.
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  const date = new Date(utc - offsetMinutes * 60_000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function fromEpoch(value: number): string | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  // Ten-digit values are seconds, thirteen-digit values are milliseconds.
  const ms = value < 1e11 ? value * 1000 : value;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getUTCFullYear();
  return year < MIN_YEAR || year > MAX_YEAR ? null : date.toISOString();
}

/** Minutes east of UTC, or null for an offset no time zone has. */
function parseOffset(zone: string | undefined): number | null {
  if (!zone || zone.toUpperCase() === 'Z') return 0;
  const match = /^([+-])(\d{2})(?::?(\d{2}))?$/.exec(zone);
  if (!match) return null;
  const hours = Number(match[2]);
  const minutes = Number(match[3] ?? 0);
  if (minutes > 59 || hours * 60 + minutes > 14 * 60) return null;
  return (match[1] === '-' ? -1 : 1) * (hours * 60 + minutes);
}

const ISO_RE =
  /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s?(Z|[+-]\d{2}(?::?\d{2})?)?$/i;
const SLASH_RE = /^(\d{1,2})([/-])(\d{1,2})\2(\d{4}|\d{2})$/;
const YEAR_SLASH_RE = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/;
const DOT_RE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/;
const MONTH_FIRST_RE = new RegExp(
  `^(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})$`,
  'i',
);
const DAY_FIRST_RE = new RegExp(
  `^(\\d{1,2})(?:st|nd|rd|th)?[\\s-](?:of\\s)?(${MONTH_PATTERN})\\.?,?[\\s-](\\d{4})$`,
  'i',
);
// A zone counts only next to a time of day: the "-2026" in "5-Jan-2026" is
// not an offset, and "Room 12 GMT" is not a date.
const EXPLICIT_ZONE_RE = /\d{1,2}:\d{2}(?::\d{2})?\s?(?:GMT|UTC|Z|[+-]\d{2}:?\d{2})$/i;
const WEEKDAY_PREFIX_RE = /^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]{0,6},?\s/i;

/**
 * Converts the date shapes job feeds actually use into an ISO 8601 UTC string.
 *
 * Accepts `Date` objects, epoch seconds or milliseconds (numbers or digit
 * strings), ISO 8601, `M/D/YYYY` and `M-D-YYYY`, `YYYY/M/D`, `D.M.YYYY`,
 * `January 5, 2026`, `5 January 2026`, `5-Jan-2026`, an optional leading
 * weekday, and RFC 2822 strings that state their time zone. Values
 * without a time zone are read as UTC so results do not depend on the machine.
 * Returns null for anything else, including impossible dates.
 */
export function toIsoDate(value: unknown, options: DateOptions = {}): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : fromEpoch(value.getTime());
  }
  if (typeof value === 'number') return fromEpoch(value);
  if (typeof value !== 'string') return null;

  if (value.length > 100) return null;
  const text = value.trim().replace(/\s+/g, ' ').replace(WEEKDAY_PREFIX_RE, '');
  if (text === '') return null;

  if (/^\d{10}$/.test(text) || /^\d{13}$/.test(text)) return fromEpoch(Number(text));

  const iso = ISO_RE.exec(text);
  if (iso) {
    const offset = parseOffset(iso[8]);
    if (offset === null) return null;
    const fraction = iso[7] ? Number(`0.${iso[7]}`) * 1000 : 0;
    return build(
      Number(iso[1]),
      Number(iso[2]),
      Number(iso[3]),
      Number(iso[4] ?? 0),
      Number(iso[5] ?? 0),
      Number(iso[6] ?? 0),
      Math.floor(fraction),
      offset,
    );
  }

  const slash = SLASH_RE.exec(text);
  if (slash) {
    const a = Number(slash[1]);
    const b = Number(slash[3]);
    let year = Number(slash[4]);
    if (year < 100) year += 2000;
    // A first number above 12 can only be a day, whatever the option says.
    const dayFirst = options.dayFirst === true || a > 12;
    return dayFirst ? build(year, b, a) : build(year, a, b);
  }

  const yearSlash = YEAR_SLASH_RE.exec(text);
  if (yearSlash) return build(Number(yearSlash[1]), Number(yearSlash[2]), Number(yearSlash[3]));

  const dot = DOT_RE.exec(text);
  if (dot) return build(Number(dot[3]), Number(dot[2]), Number(dot[1]));

  const monthFirst = MONTH_FIRST_RE.exec(text);
  if (monthFirst) {
    const month = MONTHS[monthFirst[1]!.toLowerCase()];
    return month ? build(Number(monthFirst[3]), month, Number(monthFirst[2])) : null;
  }

  const dayFirstMatch = DAY_FIRST_RE.exec(text);
  if (dayFirstMatch) {
    const month = MONTHS[dayFirstMatch[2]!.toLowerCase()];
    return month ? build(Number(dayFirstMatch[3]), month, Number(dayFirstMatch[1])) : null;
  }

  // Last resort: the platform parser, but only when the string names its own
  // time zone. Otherwise the answer would change with the local zone.
  if (EXPLICIT_ZONE_RE.test(text)) {
    const parsed = Date.parse(text);
    if (!Number.isNaN(parsed)) return fromEpoch(parsed);
  }
  return null;
}

/** Returns the `YYYY-MM-DD` part of an ISO timestamp, or null. */
export function toIsoDay(value: unknown, options: DateOptions = {}): string | null {
  const iso = toIsoDate(value, options);
  return iso ? iso.slice(0, 10) : null;
}
