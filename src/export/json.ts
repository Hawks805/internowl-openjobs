import type { JobListing } from '../types.js';

export interface JsonExportOptions {
  /** Indent the output. Default false. Ignored for NDJSON. */
  pretty?: boolean;
  /** Write one JSON object per line instead of a single array. Default false. */
  ndjson?: boolean;
  /** Leave out `descriptionHtml` to shrink the output. Default false. */
  omitHtml?: boolean;
}

/** Serializes listings as a JSON array, or as newline-delimited JSON. */
export function toJson(listings: JobListing[], options: JsonExportOptions = {}): string {
  const rows = options.omitHtml
    ? listings.map((listing) => ({ ...listing, descriptionHtml: null }))
    : listings;
  if (options.ndjson) {
    return rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length > 0 ? '\n' : '');
  }
  return JSON.stringify(rows, null, options.pretty ? 2 : undefined);
}
