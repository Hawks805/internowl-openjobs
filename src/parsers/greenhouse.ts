import { inferPeriod, normalizePeriod } from '../normalize/salary.js';
import type { ProcessingOptions } from '../options.js';
import type { ListingDraft, SalaryInput } from '../types.js';
import { asNumber, asString, isRecord } from '../utils/text.js';
import type { ParseResult } from './shared.js';
import { collectListings, readJson, unwrapRecords } from './shared.js';

function names(value: unknown, key: string): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (isRecord(item) ? asString(item[key]) : null))
    .filter((name): name is string => name !== null);
}

/** Greenhouse custom fields: `{ name, value_type, value }` where value may be a string or a list. */
function metadataValue(metadata: unknown, namePattern: RegExp): string | null {
  if (!Array.isArray(metadata)) return null;
  for (const item of metadata) {
    if (!isRecord(item)) continue;
    const name = asString(item.name);
    if (!name || !namePattern.test(name)) continue;
    const value = Array.isArray(item.value) ? item.value[0] : item.value;
    const text = asString(value);
    if (text) return text;
  }
  return null;
}

function payRange(value: unknown): SalaryInput | null {
  if (!Array.isArray(value)) return null;
  const range = value.find(
    (item) => isRecord(item) && (item.min_cents ?? item.max_cents) !== undefined,
  );
  if (!isRecord(range)) return null;
  // The API has no interval field; the period is only named in the range title.
  const top = (asNumber(range.max_cents) ?? asNumber(range.min_cents) ?? 0) / 100;
  const period = normalizePeriod(asString(range.title)) ?? inferPeriod(top);
  return {
    min: range.min_cents,
    max: range.max_cents,
    currency: range.currency_type,
    period,
    minorUnits: true,
  };
}

function toDraft(job: Record<string, unknown>): ListingDraft {
  const locationName = isRecord(job.location)
    ? asString(job.location.name)
    : asString(job.location);
  // Offices form a hierarchy that includes regions like "Americas", so they
  // are only a fallback for jobs with no location of their own.
  const locations = locationName
    ? [locationName]
    : Array.isArray(job.offices)
      ? job.offices
          .map((office) =>
            isRecord(office) ? (asString(office.location) ?? asString(office.name)) : null,
          )
          .filter((name): name is string => name !== null)
      : [];

  return {
    source: 'greenhouse',
    sourceId: job.id,
    title: job.title,
    company: job.company_name,
    department: names(job.departments, 'name')[0],
    locations,
    workplaceHint: metadataValue(
      job.metadata,
      /workplace|work\s*(?:model|mode|arrangement|location type)|remote/i,
    ),
    employmentHint: metadataValue(
      job.metadata,
      /employment\s*type|job\s*type|time\s*type|commitment/i,
    ),
    salary: payRange(job.pay_input_ranges),
    // `content` is HTML with its markup entity-escaped; normalizeListing unescapes it.
    descriptionHtml: job.content,
    url: job.absolute_url,
    postedAt: job.first_published,
    updatedAt: job.updated_at,
    expiresAt: job.application_deadline,
  };
}

/**
 * Parses a Greenhouse Job Board API response: the `{ jobs: [...] }` list from
 * `GET /v1/boards/{board}/jobs` (use `?content=true` for descriptions and
 * `&pay_transparency=true` for pay ranges), a bare array of jobs, or a single
 * job object. Accepts parsed JSON or a JSON string.
 */
export function parseGreenhouse(payload: unknown, options: ProcessingOptions = {}): ParseResult {
  const records = unwrapRecords(readJson(payload, 'greenhouse'), 'greenhouse', ['jobs']);
  return collectListings('greenhouse', records, toDraft, options);
}
