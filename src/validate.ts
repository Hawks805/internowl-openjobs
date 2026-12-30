import { ValidationError } from './errors.js';
import { isExpired } from './classify/expiration.js';
import type { JobListing, ValidationIssue, ValidationResult } from './types.js';
import { containsHtml } from './utils/html.js';
import { isHttpUrl } from './utils/url.js';

/** Fields that can be required or reported as missing. */
export type CheckableField =
  | 'title'
  | 'company'
  | 'locations'
  | 'descriptionText'
  | 'url'
  | 'applyUrl'
  | 'postedAt'
  | 'expiresAt'
  | 'salary'
  | 'employmentType'
  | 'workplaceType'
  | 'department'
  | 'sourceId';

export interface ValidateOptions {
  /** Fields whose absence is an error. Default `['title', 'url']`. */
  requiredFields?: CheckableField[];
  /** Fields whose absence is a warning. Default `['company', 'locations', 'descriptionText', 'postedAt']`. */
  recommendedFields?: CheckableField[];
  /** Descriptions shorter than this many characters get a warning. Default 80. */
  minDescriptionLength?: number;
  /** Titles longer than this many characters get a warning. Default 150. */
  maxTitleLength?: number;
  /** Report expired listings as a warning. Default true. */
  flagExpired?: boolean;
  /** The current time, for future-date and expiry checks. */
  now?: Date;
}

const DEFAULT_REQUIRED: CheckableField[] = ['title', 'url'];
const DEFAULT_RECOMMENDED: CheckableField[] = [
  'company',
  'locations',
  'descriptionText',
  'postedAt',
];

const ALL_FIELDS: CheckableField[] = [
  'title',
  'company',
  'locations',
  'descriptionText',
  'url',
  'applyUrl',
  'postedAt',
  'expiresAt',
  'salary',
  'employmentType',
  'workplaceType',
  'department',
  'sourceId',
];

function isMissing(listing: JobListing, field: CheckableField): boolean {
  const value = listing[field];
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '' || value === 'unknown';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/**
 * Lists the fields a listing has no value for. With no second argument every
 * checkable field is examined; pass a list to check only those.
 */
export function findMissingFields(
  listing: JobListing,
  fields: CheckableField[] = ALL_FIELDS,
): CheckableField[] {
  return fields.filter((field) => isMissing(listing, field));
}

const YEARLY_FACTOR = { hour: 2080, day: 260, week: 52, month: 12, year: 1 } as const;

/**
 * Checks a normalized listing for problems. Errors mean the listing should
 * not be published as-is (no title, unusable URL, contradictory dates or
 * salary). Warnings point at missing or suspicious data that may be fine.
 */
export function validateListing(
  listing: JobListing,
  options: ValidateOptions = {},
): ValidationResult {
  const issues: ValidationIssue[] = [];
  const now = options.now ?? new Date();
  const add = (
    field: string,
    code: string,
    severity: ValidationIssue['severity'],
    message: string,
  ): void => {
    issues.push({ field, code, severity, message });
  };

  const required = options.requiredFields ?? DEFAULT_REQUIRED;
  const recommended = (options.recommendedFields ?? DEFAULT_RECOMMENDED).filter(
    (field) => !required.includes(field),
  );
  for (const field of required) {
    if (isMissing(listing, field))
      add(field, `missing_${field}`, 'error', `Required field "${field}" is missing`);
  }
  for (const field of recommended) {
    if (isMissing(listing, field))
      add(field, `missing_${field}`, 'warning', `Recommended field "${field}" is missing`);
  }

  if (listing.title.length > (options.maxTitleLength ?? 150)) {
    add('title', 'title_too_long', 'warning', `Title is ${listing.title.length} characters long`);
  }
  if (listing.title !== '' && !/[\p{L}\p{N}]/u.test(listing.title)) {
    add('title', 'title_not_text', 'error', 'Title contains no letters or digits');
  }

  for (const field of ['url', 'applyUrl'] as const) {
    const value = listing[field];
    if (value !== null && !isHttpUrl(value)) {
      add(field, `invalid_${field}`, 'error', `"${field}" is not an absolute http(s) URL`);
    }
  }

  if (listing.descriptionText !== null) {
    const minimum = options.minDescriptionLength ?? 80;
    if (listing.descriptionText.length < minimum) {
      add(
        'descriptionText',
        'description_too_short',
        'warning',
        `Description is shorter than ${minimum} characters`,
      );
    }
    if (containsHtml(listing.descriptionText)) {
      add(
        'descriptionText',
        'description_contains_html',
        'warning',
        'Plain-text description still contains HTML tags',
      );
    }
  }

  const posted = listing.postedAt ? Date.parse(listing.postedAt) : null;
  const expires = listing.expiresAt ? Date.parse(listing.expiresAt) : null;
  for (const field of ['postedAt', 'updatedAt', 'expiresAt'] as const) {
    const value = listing[field];
    if (value !== null && Number.isNaN(Date.parse(value))) {
      add(field, `invalid_${field}`, 'error', `"${field}" is not a valid ISO 8601 date`);
    }
  }
  // A day of slack absorbs time-zone differences between the feed and "now".
  if (posted !== null && posted > now.getTime() + 86_400_000) {
    add('postedAt', 'posted_in_future', 'warning', 'Posting date is in the future');
  }
  if (posted !== null && expires !== null && expires < posted) {
    add(
      'expiresAt',
      'expires_before_posted',
      'error',
      'Expiry date is earlier than the posting date',
    );
  }
  if (options.flagExpired !== false && isExpired(listing, now)) {
    add('expiresAt', 'expired', 'warning', 'Listing has expired');
  }

  const salary = listing.salary;
  if (salary) {
    if (salary.min === null && salary.max === null) {
      add('salary', 'salary_empty', 'warning', 'Salary has neither a minimum nor a maximum');
    }
    if ((salary.min !== null && salary.min < 0) || (salary.max !== null && salary.max < 0)) {
      add('salary', 'salary_negative', 'error', 'Salary amounts cannot be negative');
    }
    if (salary.min !== null && salary.max !== null && salary.min > salary.max) {
      add('salary', 'salary_min_above_max', 'error', 'Salary minimum is greater than the maximum');
    }
    if (salary.currency === null)
      add('salary', 'salary_no_currency', 'warning', 'Salary has no currency');
    if (salary.period === null)
      add('salary', 'salary_no_period', 'warning', 'Salary has no pay period');
    else {
      const top = (salary.max ?? salary.min ?? 0) * YEARLY_FACTOR[salary.period];
      const bottom = (salary.min ?? salary.max ?? 0) * YEARLY_FACTOR[salary.period];
      if (top > 10_000_000 || (bottom > 0 && bottom < 1_000)) {
        add(
          'salary',
          'salary_implausible',
          'warning',
          'Salary is outside a plausible range once annualized',
        );
      }
    }
    if (
      salary.min !== null &&
      salary.max !== null &&
      salary.min > 0 &&
      salary.max / salary.min > 10
    ) {
      add(
        'salary',
        'salary_range_too_wide',
        'warning',
        'Salary maximum is more than ten times the minimum',
      );
    }
  }

  if (listing.isInternship && listing.employmentType !== 'internship') {
    add(
      'employmentType',
      'internship_type_mismatch',
      'warning',
      'Listing is flagged as an internship but has another employment type',
    );
  }

  return { valid: !issues.some((issue) => issue.severity === 'error'), issues };
}

/** Throws a {@link ValidationError} when the listing has error-level issues. */
export function assertValidListing(listing: JobListing, options: ValidateOptions = {}): void {
  const result = validateListing(listing, options);
  if (!result.valid) {
    const errors = result.issues.filter((issue) => issue.severity === 'error');
    throw new ValidationError(
      `Listing ${listing.id} is invalid: ${errors.map((issue) => issue.code).join(', ')}`,
      { id: listing.id, issues: result.issues },
    );
  }
}
