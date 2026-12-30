import { isExpired } from './classify/expiration.js';
import type { DedupeOptions, DuplicateGroup } from './dedupe.js';
import { dedupeListings } from './dedupe.js';
import { InputError, OpenJobsError } from './errors.js';
import { parseAshby } from './parsers/ashby.js';
import type { GenericOptions } from './parsers/generic.js';
import { parseGeneric } from './parsers/generic.js';
import { parseGreenhouse } from './parsers/greenhouse.js';
import { parseLever } from './parsers/lever.js';
import { parseSchemaOrg } from './parsers/schema-org.js';
import type { ParseResult } from './parsers/shared.js';
import type { JobListing, SourceName, ValidationIssue } from './types.js';
import { isRecord } from './utils/text.js';
import type { ValidateOptions } from './validate.js';
import { validateListing } from './validate.js';

export const SOURCE_NAMES: readonly SourceName[] = [
  'greenhouse',
  'lever',
  'ashby',
  'schema-org',
  'generic',
];

function hasAny(record: unknown, keys: string[]): boolean {
  return isRecord(record) && keys.some((key) => key in record);
}

/**
 * Works out which format a payload is in by looking at its shape and the
 * field names of its first record. Falls back to `generic`.
 */
export function detectSource(payload: unknown): SourceName {
  if (typeof payload === 'string') {
    const text = payload.trimStart();
    if (!/^[[{]/.test(text)) return 'schema-org';
    try {
      return detectSource(JSON.parse(text));
    } catch {
      return 'generic';
    }
  }

  const sample = Array.isArray(payload)
    ? payload[0]
    : isRecord(payload) && Array.isArray(payload.jobs)
      ? payload.jobs[0]
      : payload;

  if (isRecord(payload) && ('@context' in payload || '@graph' in payload || '@type' in payload)) {
    return 'schema-org';
  }
  if (hasAny(sample, ['@type', '@context'])) return 'schema-org';
  if (hasAny(sample, ['absolute_url', 'internal_job_id', 'first_published'])) return 'greenhouse';
  // Vendor formats are recognized by field names nobody else uses. A record
  // that merely has "text" or "descriptionHtml" is a generic record.
  if (
    hasAny(sample, ['hostedUrl']) ||
    (hasAny(sample, ['text']) &&
      isRecord(sample) &&
      isRecord(sample.categories) &&
      hasAny(sample, ['descriptionPlain', 'applyUrl', 'createdAt', 'lists']))
  ) {
    return 'lever';
  }
  if (isRecord(payload) && 'apiVersion' in payload && Array.isArray(payload.jobs)) return 'ashby';
  if (
    hasAny(sample, ['jobUrl']) &&
    hasAny(sample, ['isListed', 'descriptionHtml', 'publishedAt'])
  ) {
    return 'ashby';
  }
  return 'generic';
}

/** Parses a payload with the parser for `source`, or the detected one for `auto`. */
export function parseListings(
  payload: unknown,
  source: SourceName | 'auto' = 'auto',
  options: GenericOptions = {},
): ParseResult & { source: SourceName } {
  const resolved = source === 'auto' ? detectSource(payload) : source;
  switch (resolved) {
    case 'greenhouse':
      return { ...parseGreenhouse(payload, options), source: resolved };
    case 'lever':
      return { ...parseLever(payload, options), source: resolved };
    case 'ashby':
      return { ...parseAshby(payload, options), source: resolved };
    case 'schema-org':
      return { ...parseSchemaOrg(payload, options), source: resolved };
    case 'generic':
      return { ...parseGeneric(payload, options), source: resolved };
    default:
      throw new OpenJobsError('UNSUPPORTED_SOURCE', `Unsupported source "${String(source)}"`, {
        source,
        supported: SOURCE_NAMES,
      });
  }
}

/** One payload in a batch. */
export interface BatchInput {
  payload: unknown;
  /** Format of the payload. Default `auto`. */
  source?: SourceName | 'auto';
  /** Company name for sources that do not carry one. Overrides the batch-wide option. */
  company?: string;
  /** A name for this input (file name, board token) used in error reports. */
  label?: string;
}

export interface BatchOptions extends GenericOptions {
  /** Remove duplicate listings. Default true. Pass an object to tune matching. */
  dedupe?: boolean | DedupeOptions;
  /** Validate each listing. Default true. Pass an object to tune the rules. */
  validate?: boolean | ValidateOptions;
  /** Leave listings with validation errors out of `listings`. Default false. */
  dropInvalid?: boolean;
  /** Leave expired listings out of `listings`. Default false. */
  dropExpired?: boolean;
  /** Stop at the first failure instead of collecting it. Default false. */
  failFast?: boolean;
}

export interface BatchError {
  /** Index of the input in the batch. */
  input: number;
  label: string | null;
  error: OpenJobsError;
}

export interface ListingReport {
  id: string;
  issues: ValidationIssue[];
}

export interface BatchStats {
  /** Number of payloads given. */
  inputs: number;
  /** Listings successfully parsed, before any filtering. */
  parsed: number;
  /** Records that could not be parsed, plus payloads that failed outright. */
  failed: number;
  /** Records skipped on purpose (unlisted postings). */
  skipped: number;
  duplicatesRemoved: number;
  /** Listings with at least one error-level validation issue. */
  invalid: number;
  expired: number;
  /** Listings in the final output. */
  output: number;
  durationMs: number;
}

export interface BatchResult {
  listings: JobListing[];
  duplicates: DuplicateGroup[];
  /** Validation findings for listings that have any, keyed by listing id. */
  reports: ListingReport[];
  errors: BatchError[];
  stats: BatchStats;
}

/**
 * Runs the whole pipeline over one or more payloads: parse, normalize,
 * validate, drop duplicates, and report what happened. Payloads may be in
 * different formats; duplicates are found across all of them.
 *
 * A payload or record that fails is recorded in `errors` and the rest of the
 * batch continues, unless `failFast` is set.
 */
export function processBatch(
  inputs: BatchInput[] | BatchInput,
  options: BatchOptions = {},
): BatchResult {
  const started = performance.now();
  const batch = Array.isArray(inputs) ? inputs : [inputs];
  const now = options.now ?? new Date();
  const base: BatchOptions = { ...options, now };

  const errors: BatchError[] = [];
  let listings: JobListing[] = [];
  let skipped = 0;
  let failed = 0;

  batch.forEach((input, index) => {
    const label = input?.label ?? null;
    try {
      if (!isRecord(input) || !('payload' in input)) {
        throw new InputError(`Batch input ${index} must be an object with a "payload" property`);
      }
      const parsed = parseListings(input.payload, input.source ?? 'auto', {
        ...base,
        company: input.company ?? options.company,
      });
      listings = listings.concat(parsed.listings);
      skipped += parsed.skipped;
      for (const error of parsed.errors) {
        if (options.failFast) throw error;
        errors.push({ input: index, label, error });
        failed += 1;
      }
    } catch (cause) {
      const error =
        cause instanceof OpenJobsError
          ? cause
          : new OpenJobsError(
              'PARSE_FAILED',
              cause instanceof Error ? cause.message : String(cause),
              {},
              cause,
            );
      if (options.failFast) throw error;
      if (!errors.some((entry) => entry.error === error)) {
        errors.push({ input: index, label, error });
        failed += 1;
      }
    }
  });

  const parsedCount = listings.length;

  let duplicates: DuplicateGroup[] = [];
  let duplicatesRemoved = 0;
  if (options.dedupe !== false) {
    const result = dedupeListings(
      listings,
      typeof options.dedupe === 'object' ? options.dedupe : {},
    );
    listings = result.unique;
    duplicates = result.groups;
    duplicatesRemoved = result.removed;
  }

  const reports: ListingReport[] = [];
  const invalidIds = new Set<JobListing>();
  if (options.validate !== false) {
    const validateOptions = {
      now,
      ...(typeof options.validate === 'object' ? options.validate : {}),
    };
    for (const listing of listings) {
      const result = validateListing(listing, validateOptions);
      if (result.issues.length > 0) reports.push({ id: listing.id, issues: result.issues });
      if (!result.valid) invalidIds.add(listing);
    }
  }

  const expiredCount = listings.filter((listing) => isExpired(listing, now)).length;
  if (options.dropInvalid) listings = listings.filter((listing) => !invalidIds.has(listing));
  if (options.dropExpired) listings = listings.filter((listing) => !isExpired(listing, now));

  return {
    listings,
    duplicates,
    reports,
    errors,
    stats: {
      inputs: batch.length,
      parsed: parsedCount,
      failed,
      skipped,
      duplicatesRemoved,
      invalid: invalidIds.size,
      expired: expiredCount,
      output: listings.length,
      durationMs: Math.round((performance.now() - started) * 100) / 100,
    },
  };
}
