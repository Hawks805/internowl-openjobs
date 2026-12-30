import type { ProcessingOptions } from '../options.js';
import type { ListingDraft, SalaryInput } from '../types.js';
import { asString, humanizeSlug, isRecord } from '../utils/text.js';
import type { ParseResult } from './shared.js';
import { boardSlugFromUrl, collectListings, readJson, unwrapRecords } from './shared.js';

const LEVER_HOSTS = ['jobs.lever.co', 'jobs.eu.lever.co'];

/** Lever splits a posting into an intro, titled lists and a closing section. */
function assembleHtml(posting: Record<string, unknown>): string | null {
  const parts: string[] = [];
  const description = asString(posting.description);
  if (description) parts.push(description);
  if (Array.isArray(posting.lists)) {
    for (const list of posting.lists) {
      if (!isRecord(list)) continue;
      const heading = asString(list.text);
      const content = asString(list.content);
      if (heading) parts.push(`<h3>${heading}</h3>`);
      // `content` is a run of <li> elements with no enclosing list.
      if (content) parts.push(/<[uo]l\b/i.test(content) ? content : `<ul>${content}</ul>`);
    }
  }
  const additional = asString(posting.additional);
  if (additional) parts.push(additional);
  return parts.length > 0 ? parts.join('\n') : null;
}

function assemblePlain(posting: Record<string, unknown>): string | null {
  const parts = [asString(posting.descriptionPlain), asString(posting.additionalPlain)].filter(
    (part): part is string => part !== null,
  );
  return parts.length > 0 ? parts.join('\n\n') : null;
}

function salaryOf(posting: Record<string, unknown>): SalaryInput | string | null {
  if (isRecord(posting.salaryRange)) {
    const range = posting.salaryRange;
    return { min: range.min, max: range.max, currency: range.currency, period: range.interval };
  }
  return asString(posting.salaryDescriptionPlain) ?? asString(posting.salaryDescription);
}

function toDraft(posting: Record<string, unknown>): ListingDraft {
  const categories = isRecord(posting.categories) ? posting.categories : {};
  const all = Array.isArray(categories.allLocations)
    ? categories.allLocations.filter((value): value is string => typeof value === 'string')
    : [];
  const primary = asString(categories.location);
  const locations = all.length > 0 ? all : primary ? [primary] : [];
  // Put the primary location first so the country hint lands on it.
  if (primary && locations[0] !== primary && locations.includes(primary)) {
    locations.splice(locations.indexOf(primary), 1);
    locations.unshift(primary);
  }

  const slug = boardSlugFromUrl(posting.hostedUrl, LEVER_HOSTS);
  const html = assembleHtml(posting);

  return {
    source: 'lever',
    sourceId: posting.id,
    title: posting.text,
    // The feed has no company field; the board slug is the best available name.
    company: slug ? humanizeSlug(slug) : undefined,
    department: categories.department,
    team: categories.team,
    locations,
    countryHint: posting.country,
    workplaceHint: posting.workplaceType,
    employmentHint: categories.commitment,
    salary: salaryOf(posting),
    descriptionHtml: html,
    descriptionText: html ? undefined : assemblePlain(posting),
    url: posting.hostedUrl,
    applyUrl: posting.applyUrl,
    postedAt: posting.createdAt,
  };
}

/**
 * Parses a Lever Postings API response: the array from
 * `GET /v0/postings/{site}?mode=json` or a single posting object. Accepts
 * parsed JSON or a JSON string.
 *
 * Lever feeds do not name the company. The board slug from `hostedUrl` is
 * used as a readable fallback; pass `options.company` for the exact name.
 */
export function parseLever(payload: unknown, options: ProcessingOptions = {}): ParseResult {
  const records = unwrapRecords(readJson(payload, 'lever'), 'lever', ['postings', 'data']);
  return collectListings(
    'lever',
    records,
    (posting) => {
      const draft = toDraft(posting);
      if (options.company) draft.company = options.company;
      return draft;
    },
    options,
  );
}
