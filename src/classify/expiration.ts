import type { DateOptions } from '../utils/dates.js';
import { MONTH_PATTERN, toIsoDate } from '../utils/dates.js';

export interface ExpirationSignals {
  /** A source-provided expiry (schema.org `validThrough`, Greenhouse `application_deadline`). */
  explicit?: unknown;
  /** Text to search for a stated deadline, usually the plain-text description. */
  text?: string | null;
  /** When the listing was posted; anchors year-less deadlines and the TTL. */
  postedAt?: string | null;
}

export interface ExpirationOptions extends DateOptions {
  /** The current time. Defaults to `new Date()`; pass a fixed value in tests. */
  now?: Date;
  /**
   * Assume a listing expires this many days after it was posted when nothing
   * else says so. Off by default.
   */
  defaultTtlDays?: number;
}

export interface ExpirationResult {
  expiresAt: string | null;
  isExpired: boolean;
  /** Where the date came from. */
  basis: 'explicit' | 'text' | 'ttl' | null;
}

const DATE_FRAGMENT = [
  `${MONTH_PATTERN}\\.?\\s+\\d{1,2}(?!\\d)(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?`,
  `\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_PATTERN}\\.?(?:,?\\s+\\d{4})?`,
  '\\d{4}-\\d{2}-\\d{2}',
  '\\d{1,2}\\/\\d{1,2}\\/\\d{2,4}',
  '\\d{1,2}\\.\\d{1,2}\\.\\d{4}',
].join('|');

const DEADLINE_RE = new RegExp(
  '(?:' +
    [
      'appl(?:y|ications?(?: are)?(?: being)?(?: accepted)?)\\s+(?:by|before|until|through|no later than)',
      'applications?\\s+(?:will\\s+)?(?:close[sd]?|end[s]?|(?:are|is)\\s+due)(?:\\s+(?:on|at|by))?',
      '(?:application\\s+)?deadline(?:\\s+to\\s+apply)?(?:\\s+(?:is|of|for applications is))?',
      'closing\\s+date(?:\\s+is)?',
      '(?:posting|position|job|vacancy|role|requisition)\\s+(?:closes|expires|will close|will be removed|open until)(?:\\s+on)?',
      'open\\s+until',
      'accepted\\s+(?:until|through)',
      'closes\\s+on',
    ].join('|') +
    `)\\s{0,3}[:\\-–]?\\s{0,3}(?:[a-z]{3,6}day,?\\s{1,3})?(${DATE_FRAGMENT})`,
  'i',
);

const DAY_MS = 86_400_000;

function resolveYearless(
  fragment: string,
  reference: Date,
  anchored: boolean,
  options: DateOptions,
): string | null {
  if (/\d{4}/.test(fragment) || /\d\/\d{1,2}\/\d{2}$/.test(fragment)) {
    return toIsoDate(fragment.replace(/\s+of\s+/i, ' '), options);
  }
  const year = reference.getUTCFullYear();
  const inYear = (candidate: number): string | null =>
    toIsoDate(`${fragment.replace(/\s+of\s+/i, ' ').replace(/,$/, '')} ${candidate}`, options);

  if (anchored) {
    // "Apply by March 15" on a listing posted in February: the first such
    // date on or after the posting date.
    for (const candidate of [year, year + 1]) {
      const iso = inYear(candidate);
      if (iso && Date.parse(iso) >= reference.getTime() - DAY_MS) return iso;
    }
    return null;
  }
  // No posting date to anchor on: take the occurrence nearest to today, so a
  // deadline that passed last week is not pushed a year into the future.
  let best: string | null = null;
  for (const candidate of [year - 1, year, year + 1]) {
    const iso = inYear(candidate);
    if (!iso) continue;
    const distance = Math.abs(Date.parse(iso) - reference.getTime());
    if (best === null || distance < Math.abs(Date.parse(best) - reference.getTime())) best = iso;
  }
  return best;
}

/** A date with no time of day means "through the end of that day". */
function endOfDay(iso: string): string {
  return iso.endsWith('T00:00:00.000Z') ? `${iso.slice(0, 10)}T23:59:59.000Z` : iso;
}

/**
 * Works out when a listing stops being open. Uses the source's own expiry if
 * there is one, otherwise a deadline stated in the text ("Apply by March 15",
 * "Applications close on 2026-04-01"), otherwise an optional time-to-live
 * counted from the posting date.
 */
export function detectExpiration(
  signals: ExpirationSignals,
  options: ExpirationOptions = {},
): ExpirationResult {
  const now = options.now ?? new Date();
  const finish = (
    expiresAt: string | null,
    basis: ExpirationResult['basis'],
  ): ExpirationResult => ({
    expiresAt,
    isExpired: expiresAt !== null && Date.parse(expiresAt) < now.getTime(),
    basis,
  });

  const explicit = toIsoDate(signals.explicit, options);
  if (explicit) {
    const dateOnly =
      typeof signals.explicit === 'string' && !/\d[T ]\d{1,2}:\d{2}/.test(signals.explicit);
    return finish(dateOnly ? endOfDay(explicit) : explicit, 'explicit');
  }

  const posted = signals.postedAt ? toIsoDate(signals.postedAt) : null;

  if (signals.text) {
    const match = DEADLINE_RE.exec(signals.text);
    if (match) {
      const reference = posted ? new Date(posted) : now;
      const iso = resolveYearless(match[1]!.trim(), reference, posted !== null, options);
      if (iso) return finish(endOfDay(iso), 'text');
    }
  }

  if (options.defaultTtlDays !== undefined && options.defaultTtlDays > 0 && posted) {
    const expires = new Date(Date.parse(posted) + options.defaultTtlDays * DAY_MS);
    return finish(expires.toISOString(), 'ttl');
  }
  return finish(null, null);
}

/** True when the listing's `expiresAt` is in the past. */
export function isExpired(listing: { expiresAt: string | null }, now: Date = new Date()): boolean {
  return listing.expiresAt !== null && Date.parse(listing.expiresAt) < now.getTime();
}
