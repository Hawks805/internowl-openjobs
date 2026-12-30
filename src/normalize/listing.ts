import { classifyEmploymentType } from '../classify/employment.js';
import { detectExpiration } from '../classify/expiration.js';
import { classifyInternship } from '../classify/internship.js';
import { classifyWorkplace } from '../classify/workplace.js';
import { computeFingerprint } from '../fingerprint.js';
import type { ProcessingOptions } from '../options.js';
import type { JobListing, JobLocation, ListingDraft, Salary } from '../types.js';
import { toIsoDate } from '../utils/dates.js';
import {
  cleanHtml,
  cleanInlineText,
  containsHtml,
  decodeEntities,
  looksEscapedHtml,
} from '../utils/html.js';
import { asString } from '../utils/text.js';
import { normalizeUrl } from '../utils/url.js';
import {
  formatLocation,
  normalizeLocation,
  parseLocation,
  resolveCountry,
  splitLocations,
} from './location.js';
import { findSalaryInText, inferPeriod, normalizeSalary, parseSalary } from './salary.js';

const MAX_INLINE_LENGTH = 1000;
/** Descriptions beyond this size are cut before cleaning (about 500 pages of text). */
const MAX_DESCRIPTION_INPUT = 2_000_000;

function cleanInline(value: unknown): string | null {
  const text = asString(value);
  if (text === null) return null;
  // One-line fields are short. Cutting oversized input keeps the work bounded.
  const cleaned = cleanInlineText(text.slice(0, MAX_INLINE_LENGTH));
  return cleaned === '' ? null : cleaned;
}

function normalizeLocations(draft: ListingDraft): { locations: JobLocation[]; rawText: string } {
  const locations: JobLocation[] = [];
  const raws: string[] = [];
  const seen = new Set<string>();
  const add = (location: JobLocation): void => {
    if (location.raw) raws.push(location.raw);
    const hasPlace = location.city || location.region || location.country;
    if (!hasPlace) return;
    const key = formatLocation(location).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    locations.push(location);
  };
  for (const entry of draft.locations ?? []) {
    if (typeof entry === 'string') {
      for (const part of splitLocations(entry)) add(parseLocation(part));
    } else if (entry && typeof entry === 'object') {
      add(normalizeLocation(entry));
    }
  }
  const country = resolveCountry(draft.countryHint);
  if (country) {
    // The source says which country this is, so "Tel Aviv, IL" with a hint of
    // IL is Israel: the code was a country, not the state of Illinois.
    for (const location of locations) {
      if (location.regionCode === country.code && location.countryCode !== country.code) {
        location.region = null;
        location.regionCode = null;
        location.country = country.name;
        location.countryCode = country.code;
      }
    }
    const primary = locations[0];
    if (!primary) {
      locations.push({
        raw: country.name,
        city: null,
        region: null,
        regionCode: null,
        country: country.name,
        countryCode: country.code,
      });
    } else if (primary.country === null) {
      primary.country = country.name;
      primary.countryCode = country.code;
    }
  }
  return { locations, rawText: raws.join(' | ') };
}

function resolveSalary(
  draft: ListingDraft,
  text: string | null,
  options: ProcessingOptions,
): Salary | null {
  const salaryOptions = {
    defaultDollarCurrency: options.defaultDollarCurrency,
    inferPeriod: options.inferSalaryPeriod,
  };
  let salary: Salary | null = null;
  if (typeof draft.salary === 'string') salary = parseSalary(draft.salary, salaryOptions);
  else if (draft.salary) {
    salary = normalizeSalary(draft.salary);
    // Structured ranges sometimes omit the period; apply the same guess as for text.
    if (salary && salary.period === null && options.inferSalaryPeriod !== false) {
      salary.period = inferPeriod(salary.max ?? salary.min ?? 0);
    }
  }
  if (!salary && options.extractSalaryFromDescription !== false && text) {
    salary = findSalaryInText(text, salaryOptions);
  }
  return salary;
}

/**
 * Turns a loosely filled {@link ListingDraft} into a normalized
 * {@link JobListing}. This is the single place where cleaning, classification
 * and canonicalization happen, so every source ends up with the same shape.
 *
 * It never throws on missing data: absent fields become null (or an empty
 * title) and are reported later by `validateListing`.
 */
export function normalizeListing(draft: ListingDraft, options: ProcessingOptions = {}): JobListing {
  const title = cleanInline(draft.title) ?? '';
  const company = cleanInline(draft.company) ?? cleanInline(options.company);

  let descriptionHtml = asString(draft.descriptionHtml)?.slice(0, MAX_DESCRIPTION_INPUT) ?? null;
  if (descriptionHtml && looksEscapedHtml(descriptionHtml)) {
    descriptionHtml = decodeEntities(descriptionHtml);
  }
  const plainSource =
    asString(draft.descriptionText)?.slice(0, MAX_DESCRIPTION_INPUT) ?? descriptionHtml;
  let descriptionText = plainSource
    ? cleanHtml(plainSource, { maxLength: options.maxDescriptionLength })
    : null;
  if (descriptionText === '') descriptionText = null;
  // A "description" with no markup is plain text; do not present it as HTML.
  if (descriptionHtml && !containsHtml(descriptionHtml)) descriptionHtml = null;

  const { locations, rawText } = normalizeLocations(draft);

  const workplaceType = classifyWorkplace(
    {
      hint: draft.workplaceHint,
      remote: draft.remote,
      title,
      location: rawText,
      description: descriptionText,
    },
    {
      scanDescription: options.scanDescriptionForWorkplace,
      assumeOnsiteWhenLocated: options.assumeOnsiteWhenLocated,
    },
  );

  const internship = classifyInternship({
    title,
    employmentHint: draft.employmentHint,
    description: descriptionText,
  });
  const employmentType = classifyEmploymentType({
    hint: draft.employmentHint,
    title,
    description: descriptionText,
  });

  const dateOptions = { dayFirst: options.dayFirst };
  const postedAt = toIsoDate(draft.postedAt, dateOptions);
  const updatedAt = toIsoDate(draft.updatedAt, dateOptions);
  const expiration = detectExpiration(
    {
      explicit: draft.expiresAt,
      text: options.detectDeadlineInText === false ? null : descriptionText,
      postedAt,
    },
    { now: options.now, defaultTtlDays: options.defaultTtlDays, dayFirst: options.dayFirst },
  );

  const sourceId = asString(draft.sourceId);
  const fingerprint = computeFingerprint({ company, title, locations });

  return {
    id: `${draft.source}:${sourceId ?? fingerprint}`,
    source: draft.source,
    sourceId,
    title,
    company,
    department: cleanInline(draft.department),
    team: cleanInline(draft.team),
    locations,
    workplaceType,
    employmentType,
    isInternship: internship.isInternship,
    salary: resolveSalary(draft, descriptionText, options),
    descriptionHtml: options.keepDescriptionHtml === false ? null : descriptionHtml,
    descriptionText,
    url: normalizeUrl(draft.url, options.url),
    applyUrl: normalizeUrl(draft.applyUrl, options.url),
    postedAt,
    updatedAt,
    expiresAt: expiration.expiresAt,
    fingerprint,
  };
}
