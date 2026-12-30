import { InputError, ParseError } from '../errors.js';
import { normalizeListing } from '../normalize/listing.js';
import type { ProcessingOptions } from '../options.js';
import type { JobListing, ListingDraft, SourceName } from '../types.js';
import { isRecord } from '../utils/text.js';

export interface ParseResult {
  listings: JobListing[];
  /** One entry per record that could not be read. The rest still parse. */
  errors: ParseError[];
  /** Records deliberately left out (for example unlisted Ashby postings). */
  skipped: number;
}

/** Accepts a JSON string or an already-parsed value. */
export function readJson(payload: unknown, source: string): unknown {
  if (typeof payload !== 'string') return payload;
  const text = payload.replace(/^\ufeff/, '').trim();
  if (text === '') throw new InputError(`Empty ${source} payload`, { source });
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new InputError(`${source} payload is not valid JSON`, { source }, cause);
  }
}

/**
 * Finds the list of records in a payload: the payload itself when it is an
 * array, the first matching wrapper key (`jobs`, `data`...) when it is an
 * object, or the object itself as a single record.
 */
export function unwrapRecords(payload: unknown, source: string, wrapperKeys: string[]): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (isRecord(payload)) {
    for (const key of wrapperKeys) {
      if (Array.isArray(payload[key])) return payload[key] as unknown[];
    }
    return [payload];
  }
  throw new InputError(`${source} payload must be an object or an array`, {
    source,
    received: payload === null ? 'null' : typeof payload,
  });
}

/**
 * Maps each record to a draft and normalizes it. A record that is not an
 * object, or whose mapper throws, becomes a ParseError; mappers return null to
 * skip a record on purpose.
 */
export function collectListings(
  source: SourceName,
  records: unknown[],
  toDraft: (record: Record<string, unknown>) => ListingDraft | null,
  options: ProcessingOptions,
): ParseResult {
  const result: ParseResult = { listings: [], errors: [], skipped: 0 };
  records.forEach((record, index) => {
    if (!isRecord(record)) {
      const received = record === null ? 'null' : Array.isArray(record) ? 'array' : typeof record;
      result.errors.push(
        new ParseError(source, `Record ${index} is ${received}, expected an object`, index),
      );
      return;
    }
    try {
      const draft = toDraft(record);
      if (draft === null) {
        result.skipped += 1;
        return;
      }
      result.listings.push(normalizeListing(draft, options));
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      result.errors.push(
        new ParseError(source, `Record ${index} could not be parsed: ${reason}`, index, cause),
      );
    }
  });
  return result;
}

/** Reads the first path segment of a hosted job URL on one of the given hosts. */
export function boardSlugFromUrl(url: unknown, hosts: string[]): string | null {
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    if (!hosts.includes(parsed.hostname.toLowerCase())) return null;
    const slug = parsed.pathname.split('/').filter(Boolean)[0];
    return slug ? decodeURIComponent(slug) : null;
  } catch {
    return null;
  }
}
