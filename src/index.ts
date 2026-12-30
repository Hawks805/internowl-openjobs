/**
 * internowl-openjobs: parse, normalize, validate and deduplicate job listings.
 *
 * Start with {@link processBatch} for the whole pipeline, or use a single
 * parser such as {@link parseGreenhouse} and the helpers below it.
 */

export type {
  EmploymentType,
  IssueSeverity,
  JobListing,
  JobLocation,
  ListingDraft,
  LocationInput,
  Salary,
  SalaryInput,
  SalaryPeriod,
  SourceName,
  ValidationIssue,
  ValidationResult,
  WorkplaceType,
} from './types.js';
export type { ProcessingOptions } from './options.js';

// Pipeline
export { detectSource, parseListings, processBatch, SOURCE_NAMES } from './pipeline.js';
export type {
  BatchError,
  BatchInput,
  BatchOptions,
  BatchResult,
  BatchStats,
  ListingReport,
} from './pipeline.js';

// Parsers
export { parseGreenhouse } from './parsers/greenhouse.js';
export { parseLever } from './parsers/lever.js';
export { parseAshby } from './parsers/ashby.js';
export { extractJsonLd, parseSchemaOrg } from './parsers/schema-org.js';
export type { JsonLdExtraction } from './parsers/schema-org.js';
export { parseGeneric } from './parsers/generic.js';
export type { GenericField, GenericOptions } from './parsers/generic.js';
export type { ParseResult } from './parsers/shared.js';

// Normalization
export { normalizeListing } from './normalize/listing.js';
export {
  annualizeSalary,
  findSalaryInText,
  inferPeriod,
  normalizePeriod,
  normalizeSalary,
  parseSalary,
} from './normalize/salary.js';
export type { AnnualizeOptions, SalaryOptions } from './normalize/salary.js';
export { CURRENCY_CODES, detectCurrency, normalizeCurrencyCode } from './normalize/currency.js';
export type { CurrencyOptions } from './normalize/currency.js';
export {
  formatLocation,
  normalizeLocation,
  parseLocation,
  resolveCountry,
  splitLocations,
} from './normalize/location.js';

// Classification
export { classifyWorkplace } from './classify/workplace.js';
export type { WorkplaceOptions, WorkplaceSignals } from './classify/workplace.js';
export { classifyEmploymentType } from './classify/employment.js';
export type { EmploymentSignals } from './classify/employment.js';
export { classifyInternship, isInternship } from './classify/internship.js';
export type { InternshipResult, InternshipSignals } from './classify/internship.js';
export { detectExpiration, isExpired } from './classify/expiration.js';
export type {
  ExpirationOptions,
  ExpirationResult,
  ExpirationSignals,
} from './classify/expiration.js';

// Duplicates
export { areDuplicates, dedupeListings } from './dedupe.js';
export type { DedupeOptions, DedupeResult, DuplicateGroup, DuplicateReason } from './dedupe.js';
export { computeFingerprint, normalizeCompanyName, normalizeTitle } from './fingerprint.js';

// Validation
export { assertValidListing, findMissingFields, validateListing } from './validate.js';
export type { CheckableField, ValidateOptions } from './validate.js';

// Export
export { toJson } from './export/json.js';
export type { JsonExportOptions } from './export/json.js';
export { DEFAULT_CSV_COLUMNS, toCsv } from './export/csv.js';
export type { CsvColumn, CsvExportOptions } from './export/csv.js';

// Fetching public boards
export { buildBoardUrl, fetchBoard } from './fetch.js';
export type {
  AbortSignalLike,
  FetchableSource,
  FetchBoardOptions,
  FetchLike,
  FetchResponseLike,
} from './fetch.js';

// Utilities
export { cleanHtml, containsHtml, decodeEntities } from './utils/html.js';
export type { CleanHtmlOptions } from './utils/html.js';
export { toIsoDate, toIsoDay } from './utils/dates.js';
export type { DateOptions } from './utils/dates.js';
export { isHttpUrl, normalizeUrl } from './utils/url.js';
export type { UrlOptions } from './utils/url.js';

// Errors
export {
  FetchError,
  InputError,
  isOpenJobsError,
  OpenJobsError,
  ParseError,
  RateLimitError,
  ValidationError,
} from './errors.js';
export type { ErrorCode, ErrorDetails } from './errors.js';

export { VERSION } from './version.js';
