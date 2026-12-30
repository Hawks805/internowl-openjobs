import type { ProcessingOptions } from '../options.js';
import type { ListingDraft, LocationInput, SalaryInput } from '../types.js';
import { asNumber, asString, humanizeSlug, isRecord } from '../utils/text.js';
import type { ParseResult } from './shared.js';
import { boardSlugFromUrl, collectListings, readJson, unwrapRecords } from './shared.js';

const ASHBY_HOSTS = ['jobs.ashbyhq.com'];

/**
 * The documentation shows `address` holding the postal fields directly; live
 * responses nest them under `postalAddress`. Both are accepted.
 */
function locationOf(text: unknown, address: unknown): string | LocationInput | null {
  const raw = asString(text) ?? undefined;
  const postal = isRecord(address)
    ? isRecord(address.postalAddress)
      ? address.postalAddress
      : address
    : null;
  if (postal) {
    const city = asString(postal.addressLocality) ?? undefined;
    const region = asString(postal.addressRegion) ?? undefined;
    const country = asString(postal.addressCountry) ?? undefined;
    if (city || region || country) return { raw, city, region, country };
  }
  return raw ?? null;
}

function salaryComponent(components: unknown): SalaryInput | null {
  if (!Array.isArray(components)) return null;
  for (const component of components) {
    if (!isRecord(component)) continue;
    if (asString(component.compensationType)?.toLowerCase() !== 'salary') continue;
    if (asNumber(component.minValue) === null && asNumber(component.maxValue) === null) continue;
    return {
      min: component.minValue,
      max: component.maxValue,
      currency: component.currencyCode,
      period: component.interval,
    };
  }
  return null;
}

function salaryOf(compensation: unknown): SalaryInput | string | null {
  if (!isRecord(compensation)) return null;
  const summary = salaryComponent(compensation.summaryComponents);
  if (summary) return summary;
  if (Array.isArray(compensation.compensationTiers)) {
    for (const tier of compensation.compensationTiers) {
      const fromTier = isRecord(tier) ? salaryComponent(tier.components) : null;
      if (fromTier) return fromTier;
    }
  }
  return (
    asString(compensation.scrapeableCompensationSalarySummary) ??
    asString(compensation.compensationTierSummary)
  );
}

function toDraft(job: Record<string, unknown>, options: ProcessingOptions): ListingDraft | null {
  if (job.isListed === false && options.includeUnlisted !== true) return null;

  const locations: Array<string | LocationInput> = [];
  const primary = locationOf(job.location, job.address);
  if (primary) locations.push(primary);
  if (Array.isArray(job.secondaryLocations)) {
    for (const secondary of job.secondaryLocations) {
      if (!isRecord(secondary)) continue;
      const location = locationOf(secondary.location, secondary.address);
      if (location) locations.push(location);
    }
  }

  const slug = boardSlugFromUrl(job.jobUrl, ASHBY_HOSTS);
  // `id` is present in responses but absent from the documentation, so fall
  // back to the id segment of the job URL.
  let sourceId: unknown = job.id;
  if (asString(sourceId) === null && typeof job.jobUrl === 'string') {
    sourceId = /\/([0-9a-f-]{36})(?:[/?#]|$)/i.exec(job.jobUrl)?.[1];
  }

  return {
    source: 'ashby',
    sourceId,
    title: job.title,
    company: options.company ?? (slug ? humanizeSlug(slug) : undefined),
    department: job.department,
    team: job.team,
    locations,
    workplaceHint: job.workplaceType,
    // `isRemote` is true for hybrid roles too, so it only matters when
    // `workplaceType` is missing.
    remote: typeof job.isRemote === 'boolean' ? job.isRemote : undefined,
    employmentHint: job.employmentType,
    salary: salaryOf(job.compensation),
    descriptionHtml: job.descriptionHtml,
    descriptionText: asString(job.descriptionHtml) ? undefined : job.descriptionPlain,
    url: job.jobUrl,
    applyUrl: job.applyUrl,
    postedAt: job.publishedAt,
  };
}

/**
 * Parses an Ashby job posting API response: `{ jobs: [...] }` from
 * `GET /posting-api/job-board/{board}` (add `?includeCompensation=true` for
 * pay data), a bare array, or a single job. Accepts parsed JSON or a JSON
 * string.
 *
 * Postings with `isListed: false` are skipped unless `includeUnlisted` is set.
 * The feed does not name the company; pass `options.company` for the exact
 * name, otherwise the board slug from `jobUrl` is used.
 */
export function parseAshby(payload: unknown, options: ProcessingOptions = {}): ParseResult {
  const records = unwrapRecords(readJson(payload, 'ashby'), 'ashby', ['jobs']);
  return collectListings('ashby', records, (job) => toDraft(job, options), options);
}
