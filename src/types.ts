/** Formats this toolkit knows how to read. */
export type SourceName = 'greenhouse' | 'lever' | 'ashby' | 'schema-org' | 'generic';

export type WorkplaceType = 'remote' | 'hybrid' | 'onsite' | 'unknown';

export type EmploymentType =
  | 'full_time'
  | 'part_time'
  | 'contract'
  | 'temporary'
  | 'internship'
  | 'volunteer'
  | 'per_diem'
  | 'other'
  | 'unknown';

export type SalaryPeriod = 'hour' | 'day' | 'week' | 'month' | 'year';

/** A normalized pay range. Amounts are in major currency units (dollars, not cents). */
export interface Salary {
  min: number | null;
  max: number | null;
  /** ISO 4217 code, e.g. `USD`. */
  currency: string | null;
  period: SalaryPeriod | null;
  /** The text the range was read from, when it came from free text. */
  raw?: string;
}

export interface JobLocation {
  /** The location exactly as the source gave it. */
  raw: string;
  city: string | null;
  /** State, province or region name. */
  region: string | null;
  /** Postal abbreviation for US states and Canadian provinces, e.g. `NY`. */
  regionCode: string | null;
  country: string | null;
  /** ISO 3166-1 alpha-2 code, e.g. `US`. */
  countryCode: string | null;
}

/** The normalized shape every parser produces. */
export interface JobListing {
  /** `<source>:<sourceId>` when the source has an id, otherwise `<source>:<fingerprint>`. */
  id: string;
  source: SourceName;
  sourceId: string | null;
  title: string;
  company: string | null;
  department: string | null;
  team: string | null;
  locations: JobLocation[];
  workplaceType: WorkplaceType;
  employmentType: EmploymentType;
  isInternship: boolean;
  salary: Salary | null;
  descriptionHtml: string | null;
  descriptionText: string | null;
  url: string | null;
  applyUrl: string | null;
  /** ISO 8601 UTC timestamps. */
  postedAt: string | null;
  updatedAt: string | null;
  expiresAt: string | null;
  /** Stable hash of company + title + first location, used for duplicate detection. */
  fingerprint: string;
}

/** A structured salary as sources tend to express it, before normalization. */
export interface SalaryInput {
  min?: unknown;
  max?: unknown;
  currency?: unknown;
  /** Any period-ish string: `YEAR`, `per-year-salary`, `1 YEAR`, `hourly`... */
  period?: unknown;
  /** Set when amounts are in minor units (cents). */
  minorUnits?: boolean;
}

/** A location with whatever structure the source already provided. */
export interface LocationInput {
  raw?: string;
  city?: string;
  region?: string;
  country?: string;
}

/**
 * The loose intermediate record a source parser fills in. `normalizeListing`
 * turns it into a {@link JobListing}. Every field is optional and unvalidated.
 */
export interface ListingDraft {
  source: SourceName;
  sourceId?: unknown;
  title?: unknown;
  company?: unknown;
  department?: unknown;
  team?: unknown;
  locations?: Array<string | LocationInput>;
  /** Country (name or ISO code) for the primary location when its text does not say. */
  countryHint?: unknown;
  /** Source-provided workplace value such as `remote`, `Hybrid`, `TELECOMMUTE`. */
  workplaceHint?: unknown;
  /** Explicit remote flag from the source, when it has one. */
  remote?: boolean;
  /** Source-provided employment value such as `FULL_TIME`, `Intern`, `Contract`. */
  employmentHint?: unknown;
  salary?: SalaryInput | string | null;
  descriptionHtml?: unknown;
  descriptionText?: unknown;
  url?: unknown;
  applyUrl?: unknown;
  postedAt?: unknown;
  updatedAt?: unknown;
  expiresAt?: unknown;
}

export type IssueSeverity = 'error' | 'warning';

export interface ValidationIssue {
  field: string;
  /** Machine-readable code, e.g. `missing_title`. */
  code: string;
  severity: IssueSeverity;
  message: string;
}

export interface ValidationResult {
  /** True when there are no `error` issues. Warnings do not affect validity. */
  valid: boolean;
  issues: ValidationIssue[];
}
