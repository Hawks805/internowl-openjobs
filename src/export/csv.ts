import { InputError } from '../errors.js';
import { formatLocation } from '../normalize/location.js';
import type { JobListing } from '../types.js';

export type CsvColumn =
  | 'id'
  | 'source'
  | 'source_id'
  | 'title'
  | 'company'
  | 'department'
  | 'team'
  | 'locations'
  | 'city'
  | 'region'
  | 'country'
  | 'workplace_type'
  | 'employment_type'
  | 'is_internship'
  | 'salary_min'
  | 'salary_max'
  | 'salary_currency'
  | 'salary_period'
  | 'url'
  | 'apply_url'
  | 'posted_at'
  | 'updated_at'
  | 'expires_at'
  | 'fingerprint'
  | 'description';

/** Every column except `description`, which is long and opt-in. */
export const DEFAULT_CSV_COLUMNS: readonly CsvColumn[] = [
  'id',
  'source',
  'source_id',
  'title',
  'company',
  'department',
  'team',
  'locations',
  'city',
  'region',
  'country',
  'workplace_type',
  'employment_type',
  'is_internship',
  'salary_min',
  'salary_max',
  'salary_currency',
  'salary_period',
  'url',
  'apply_url',
  'posted_at',
  'updated_at',
  'expires_at',
  'fingerprint',
];

export interface CsvExportOptions {
  /** Columns to write, in order. Default {@link DEFAULT_CSV_COLUMNS}. */
  columns?: CsvColumn[];
  /** Field separator. Default `,`. */
  delimiter?: string;
  /** Line ending. Default `\r\n`, as RFC 4180 specifies. */
  eol?: string;
  /** Write the header row. Default true. */
  header?: boolean;
  /** Prefix the file with a UTF-8 byte order mark so Excel detects the encoding. Default false. */
  bom?: boolean;
  /**
   * Prefix cells that begin with `=`, `+`, `-`, `@`, tab or carriage return
   * with an apostrophe so spreadsheets do not run them as formulas.
   * Default true; job feeds are untrusted input.
   */
  sanitizeFormulas?: boolean;
}

const GETTERS: Record<CsvColumn, (listing: JobListing) => string | number | boolean | null> = {
  id: (l) => l.id,
  source: (l) => l.source,
  source_id: (l) => l.sourceId,
  title: (l) => l.title,
  company: (l) => l.company,
  department: (l) => l.department,
  team: (l) => l.team,
  locations: (l) => l.locations.map((location) => formatLocation(location)).join(' | '),
  city: (l) => l.locations[0]?.city ?? null,
  region: (l) => l.locations[0]?.regionCode ?? l.locations[0]?.region ?? null,
  country: (l) => l.locations[0]?.countryCode ?? l.locations[0]?.country ?? null,
  workplace_type: (l) => l.workplaceType,
  employment_type: (l) => l.employmentType,
  is_internship: (l) => l.isInternship,
  salary_min: (l) => l.salary?.min ?? null,
  salary_max: (l) => l.salary?.max ?? null,
  salary_currency: (l) => l.salary?.currency ?? null,
  salary_period: (l) => l.salary?.period ?? null,
  url: (l) => l.url,
  apply_url: (l) => l.applyUrl,
  posted_at: (l) => l.postedAt,
  updated_at: (l) => l.updatedAt,
  expires_at: (l) => l.expiresAt,
  fingerprint: (l) => l.fingerprint,
  description: (l) => l.descriptionText,
};

function escapeCell(value: string, delimiter: string, sanitize: boolean): string {
  let text = value;
  // Spreadsheets skip leading whitespace and invisible characters before
  // deciding that a cell is a formula, so the check does too.
  if (sanitize && /^[\t\r]|^[\s\u200b-\u200d\u2060\ufeff]*[=+\-@]/.test(text)) text = `'${text}`;
  if (
    text.includes('"') ||
    text.includes(delimiter) ||
    /[\r\n]/.test(text) ||
    /^\s|\s$/.test(text)
  ) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Serializes listings as RFC 4180 CSV. Nested data is flattened: all locations
 * are joined into one `locations` cell, the first location also fills `city`,
 * `region` and `country`, and salary is spread over four columns.
 */
export function toCsv(listings: JobListing[], options: CsvExportOptions = {}): string {
  const columns = options.columns ?? [...DEFAULT_CSV_COLUMNS];
  const delimiter = options.delimiter ?? ',';
  const eol = options.eol ?? '\r\n';
  const sanitize = options.sanitizeFormulas !== false;

  if (delimiter.length !== 1 || /["\r\n]/.test(delimiter)) {
    throw new InputError(
      'CSV delimiter must be a single character other than a quote or line break',
      { delimiter },
    );
  }
  for (const column of columns) {
    if (!Object.hasOwn(GETTERS, column))
      throw new InputError(`Unknown CSV column "${column}"`, { column });
  }

  const lines: string[] = [];
  if (options.header !== false) lines.push(columns.join(delimiter));
  for (const listing of listings) {
    const cells = columns.map((column) => {
      const value = GETTERS[column](listing);
      if (value === null) return '';
      // Numbers and booleans are written as-is; only text can carry a formula.
      if (typeof value !== 'string') return String(value);
      return escapeCell(value, delimiter, sanitize);
    });
    lines.push(cells.join(delimiter));
  }
  const body = lines.join(eol) + (lines.length > 0 ? eol : '');
  return (options.bom ? '\ufeff' : '') + body;
}
