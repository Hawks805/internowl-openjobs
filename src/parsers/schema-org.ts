import { ParseError } from '../errors.js';
import type { ProcessingOptions } from '../options.js';
import type { ListingDraft, LocationInput, SalaryInput } from '../types.js';
import { asNumber, asString, isRecord } from '../utils/text.js';
import type { ParseResult } from './shared.js';
import { collectListings } from './shared.js';

/** `Text` values in JSON-LD may be a string, a `{ name }` node, or a list of either. */
function textOf(value: unknown): string | null {
  if (Array.isArray(value)) return textOf(value[0]);
  if (isRecord(value))
    return asString(value.name) ?? asString(value['@value']) ?? asString(value.value);
  return asString(value);
}

function isJobPosting(node: Record<string, unknown>): boolean {
  const type = node['@type'];
  const types = Array.isArray(type) ? type : [type];
  return types.some(
    (entry) => typeof entry === 'string' && /(?:^|[/:#])JobPosting$/i.test(entry.trim()),
  );
}

/** Walks a JSON-LD value and collects every JobPosting node, including those inside `@graph`. */
function findPostings(value: unknown, found: Array<Record<string, unknown>>, depth = 0): void {
  if (depth > 8) return;
  if (Array.isArray(value)) {
    for (const item of value) findPostings(item, found, depth + 1);
    return;
  }
  if (!isRecord(value)) return;
  if (isJobPosting(value)) {
    found.push(value);
    return;
  }
  if (value['@graph'] !== undefined) findPostings(value['@graph'], found, depth + 1);
  if (value.mainEntity !== undefined) findPostings(value.mainEntity, found, depth + 1);
  if (value.itemListElement !== undefined) findPostings(value.itemListElement, found, depth + 1);
  if (value.item !== undefined) findPostings(value.item, found, depth + 1);
}

export interface JsonLdExtraction {
  /** Every JSON-LD value found, in document order. */
  blocks: unknown[];
  /** One entry per `<script>` block whose content was not valid JSON. */
  errors: ParseError[];
}

const LD_JSON_TYPE = /\btype\s?=\s?["']?application\/ld\+json\b/i;

/**
 * Pulls the contents of every `application/ld+json` script out of an HTML
 * page. The page is scanned once from left to right.
 */
export function extractJsonLd(html: string): JsonLdExtraction {
  const blocks: unknown[] = [];
  const errors: ParseError[] = [];
  const lower = html.toLowerCase();
  let index = 0;
  let position = 0;
  for (;;) {
    const open = lower.indexOf('<script', position);
    if (open === -1) break;
    const tagEnd = html.indexOf('>', open);
    if (tagEnd === -1) break;
    const close = lower.indexOf('</script', tagEnd);
    if (close === -1) break;
    position = close + 8;
    if (!LD_JSON_TYPE.test(html.slice(open, Math.min(tagEnd, open + 2000)))) continue;

    const body = html
      .slice(tagEnd + 1, close)
      .trim()
      .replace(/^<!--/, '')
      .replace(/-->$/, '')
      .replace(/^\/\*<!\[CDATA\[\*\//, '')
      .replace(/\/\*\]\]>\*\/$/, '')
      .trim();
    if (body !== '') {
      try {
        blocks.push(JSON.parse(body));
      } catch (cause) {
        errors.push(
          new ParseError('schema-org', `JSON-LD block ${index} is not valid JSON`, index, cause),
        );
      }
    }
    index += 1;
  }
  return { blocks, errors };
}

function addressOf(place: unknown): string | LocationInput | null {
  if (typeof place === 'string') return asString(place);
  if (!isRecord(place)) return null;
  const address = place.address ?? place;
  if (typeof address === 'string') return asString(address);
  if (!isRecord(address)) return textOf(place);
  const city = textOf(address.addressLocality) ?? undefined;
  const region = textOf(address.addressRegion) ?? undefined;
  const country = textOf(address.addressCountry) ?? undefined;
  if (city || region || country) return { city, region, country };
  return textOf(place);
}

function locationsOf(posting: Record<string, unknown>): Array<string | LocationInput> {
  const places = Array.isArray(posting.jobLocation) ? posting.jobLocation : [posting.jobLocation];
  const locations = places
    .map((place) => addressOf(place))
    .filter((location): location is string | LocationInput => location !== null);
  if (locations.length > 0) return locations;

  // Fully remote postings name the countries applicants may live in instead.
  const requirements = Array.isArray(posting.applicantLocationRequirements)
    ? posting.applicantLocationRequirements
    : [posting.applicantLocationRequirements];
  return requirements
    .map((area) => textOf(area))
    .filter((name): name is string => name !== null)
    .map((name) => ({ raw: name, country: name }));
}

function salaryOf(posting: Record<string, unknown>): SalaryInput | string | null {
  const base = posting.baseSalary ?? posting.estimatedSalary;
  const fallbackCurrency = posting.salaryCurrency;
  const candidate = Array.isArray(base) ? base[0] : base;
  if (typeof candidate === 'number') {
    return { min: candidate, max: candidate, currency: fallbackCurrency };
  }
  if (typeof candidate === 'string') {
    return asNumber(candidate) !== null
      ? { min: candidate, max: candidate, currency: fallbackCurrency }
      : candidate;
  }
  if (!isRecord(candidate)) return null;

  const currency = candidate.currency ?? fallbackCurrency;
  const value = candidate.value;
  if (isRecord(value)) {
    const single = value.value;
    return {
      min: value.minValue ?? single,
      max: value.maxValue ?? single,
      currency,
      period: value.unitText ?? candidate.unitText,
    };
  }
  const single = value ?? undefined;
  return {
    min: candidate.minValue ?? single,
    max: candidate.maxValue ?? single,
    currency,
    period: candidate.unitText,
  };
}

function identifierOf(value: unknown): string | null {
  if (Array.isArray(value)) return identifierOf(value[0]);
  if (isRecord(value))
    return asString(value.value) ?? asString(value['@id']) ?? asString(value.name);
  return asString(value);
}

function toDraft(posting: Record<string, unknown>): ListingDraft {
  const organization = posting.hiringOrganization;
  return {
    source: 'schema-org',
    sourceId: identifierOf(posting.identifier),
    title: textOf(posting.title) ?? textOf(posting.name),
    company: textOf(organization),
    department: textOf(posting.employmentUnit),
    locations: locationsOf(posting),
    workplaceHint: textOf(posting.jobLocationType),
    employmentHint: posting.employmentType,
    salary: salaryOf(posting),
    descriptionHtml: textOf(posting.description),
    url: textOf(posting.url) ?? textOf(posting['@id']),
    postedAt: textOf(posting.datePosted),
    expiresAt: textOf(posting.validThrough),
  };
}

/**
 * Parses schema.org `JobPosting` structured data. The input can be:
 *
 * - a JobPosting object, or an array of them;
 * - any JSON-LD document that contains JobPostings (`@graph`, `ItemList`...);
 * - a JSON string of either;
 * - the HTML of a page, in which case every `application/ld+json` script is read.
 *
 * Tolerates the variations found in the wild: `employmentType` as a list,
 * `baseSalary` as a bare number, `addressCountry` as a `Country` node, and
 * several `jobLocation` entries.
 */
export function parseSchemaOrg(payload: unknown, options: ProcessingOptions = {}): ParseResult {
  const preliminary: ParseError[] = [];
  let document: unknown = payload;

  if (typeof payload === 'string') {
    const text = payload.replace(/^\ufeff/, '').trim();
    if (/^[[{]/.test(text)) {
      try {
        document = JSON.parse(text);
      } catch (cause) {
        preliminary.push(new ParseError('schema-org', 'Payload is not valid JSON', null, cause));
        document = [];
      }
    } else {
      const extraction = extractJsonLd(text);
      preliminary.push(...extraction.errors);
      if (extraction.blocks.length === 0 && extraction.errors.length === 0) {
        // Not JSON and no structured data: the input is not something this
        // parser can read. Saying so beats reporting zero listings.
        const hint = text.includes('\u0000')
          ? ' The text contains NUL characters; it may be UTF-16 and need converting to UTF-8.'
          : '';
        preliminary.push(
          new ParseError(
            'schema-org',
            `Input is neither JSON nor HTML with application/ld+json blocks.${hint}`,
            null,
          ),
        );
      }
      document = extraction.blocks;
    }
  }

  const postings: Array<Record<string, unknown>> = [];
  findPostings(document, postings);
  const result = collectListings('schema-org', postings, toDraft, options);
  result.errors.unshift(...preliminary);
  return result;
}
