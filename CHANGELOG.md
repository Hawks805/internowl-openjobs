# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-30

First public release.

### Added

- Parsers for the Greenhouse Job Board API, the Lever Postings API, the Ashby
  job posting API and schema.org `JobPosting` JSON-LD (as objects, JSON or
  embedded in an HTML page).
- `parseGeneric` for arbitrary job records, with alias-based field matching
  and a `fieldMap` option.
- One normalized `JobListing` shape for every source.
- Salary parsing from text and from structured ranges, with currency
  detection, period normalization and annualization.
- Location parsing into city, region and country, with US state, Canadian
  province and ISO country codes, and a built-in list of large cities that
  settles two-letter codes shared by a state and a country.
- Classification of workplace type, employment type and internships.
- Expiry detection from explicit dates, deadlines stated in descriptions, and
  an optional time-to-live.
- HTML-to-text cleaning with a single-pass scanner, date standardization and
  URL canonicalization.
- Duplicate detection across sources by source id, URL, fingerprint and
  near-identical title, checked against descriptions, with a report of what
  was merged and why.
- Validation with error and warning levels, and missing-field reporting.
- JSON, NDJSON and CSV export, with spreadsheet formula neutralization.
- `processBatch` to run the whole pipeline over mixed inputs.
- `fetchBoard` for the vendors' documented public endpoints: one request, no
  retries, no redirects, and a response size limit.
- The `openjobs` command-line interface.
- Structured errors with stable codes.
- Length limits on titles, salary text, location text and descriptions, so
  running time grows in step with input size.

[0.1.0]: https://github.com/Hawks805/internowl-openjobs/releases/tag/v0.1.0
