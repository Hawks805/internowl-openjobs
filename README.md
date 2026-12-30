# InternOwl OpenJobs

[![CI](https://github.com/Hawks805/internowl-openjobs/actions/workflows/ci.yml/badge.svg)](https://github.com/Hawks805/internowl-openjobs/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/Hawks805/internowl-openjobs)](LICENSE)
[![Release](https://img.shields.io/github/v/release/Hawks805/internowl-openjobs)](https://github.com/Hawks805/internowl-openjobs/releases)
![Runtime dependencies: 0](https://img.shields.io/badge/runtime%20dependencies-0-brightgreen)
![Types included](https://img.shields.io/badge/types-included-blue)

A TypeScript toolkit for turning job listings from different applicant
tracking systems into one clean, validated, deduplicated shape.

Greenhouse, Lever and Ashby each publish a public jobs feed, and career pages
embed schema.org `JobPosting` data. They all describe the same thing in
different ways: pay in cents or in prose, locations as free text, HTML that is
sometimes escaped, dates as ISO strings or epoch milliseconds. OpenJobs reads
all of them and gives you the same `JobListing` object every time.

```ts
import { processBatch } from 'internowl-openjobs';

const { listings, stats } = processBatch([
  { payload: greenhouseResponse },
  { payload: leverResponse, company: 'Northwind Labs' },
  { payload: careerPageHtml },
]);

listings[0];
// {
//   id: 'greenhouse:7000001',
//   title: 'Software Engineering Intern (Summer 2027)',
//   company: 'Example Robotics, Inc.',
//   locations: [{ city: 'Boston', regionCode: 'MA', countryCode: 'US', ... }],
//   workplaceType: 'hybrid',
//   employmentType: 'internship',
//   isInternship: true,
//   salary: { min: 38, max: 46, currency: 'USD', period: 'hour' },
//   descriptionText: 'Example Robotics builds warehouse robots.\n\n...',
//   url: 'https://boards.greenhouse.io/examplerobotics/jobs/7000001',
//   postedAt: '2026-11-02T15:00:00.000Z',
//   expiresAt: '2027-01-15T23:59:59.000Z',
//   ...
// }
```

- No runtime dependencies. Works in Node.js 18.3 and later, as ESM or CommonJS.
- Works offline: every parser takes data you already have. Fetching is optional.
- Written in strict TypeScript; types ship with the package.
- Bad records are reported, not thrown, so one broken listing does not lose a batch.

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [What it does](#what-it-does)
- [How it fits together](#how-it-fits-together)
- [Command line](#command-line)
- [Examples](#examples)
- [Options](#options)
- [Errors](#errors)
- [Performance](#performance)
- [Scope and limits](#scope-and-limits)
- [Documentation](#documentation)
- [Contributing](#contributing)

## Install

The package is not on the npm registry yet. Download the tarball attached to
the latest release and install it:

```sh
curl -LO https://github.com/Hawks805/internowl-openjobs/releases/download/v0.1.0/internowl-openjobs-0.1.0.tgz
npm install ./internowl-openjobs-0.1.0.tgz
```

`SHA256SUMS.txt` on the release page holds the tarball's checksum. Recent
versions of npm refuse to install straight from a URL unless you pass
`--allow-remote=all`, which is why the download is a separate step.

Or build from source:

```sh
git clone https://github.com/Hawks805/internowl-openjobs.git
cd internowl-openjobs
npm install
npm run build
```

## Quick start

### 1. Parse a feed you already have

```ts
import { parseGreenhouse } from 'internowl-openjobs';

const response = await fetch(
  'https://boards-api.greenhouse.io/v1/boards/YOUR_BOARD/jobs?content=true',
);
const { listings, errors } = parseGreenhouse(await response.json());

console.log(`${listings.length} listings, ${errors.length} unreadable records`);
```

Each source has its own parser: `parseGreenhouse`, `parseLever`, `parseAshby`,
`parseSchemaOrg`, and `parseGeneric` for anything else. If you do not know
which format you are holding, `parseListings(payload)` works it out.

### 2. Run the whole pipeline

`processBatch` parses, normalizes, validates and removes duplicates in one
call, across as many payloads as you give it.

```ts
import { processBatch, toCsv } from 'internowl-openjobs';

const result = processBatch(
  [
    { payload: greenhouseJson, label: 'acme-greenhouse' },
    { payload: leverJson, label: 'acme-lever', company: 'Acme' },
  ],
  { dropExpired: true },
);

console.log(result.stats);
// { inputs: 2, parsed: 148, failed: 0, skipped: 0, duplicatesRemoved: 6,
//   invalid: 1, expired: 4, output: 138, durationMs: 21.4 }

await writeFile('jobs.csv', toCsv(result.listings));
```

### 3. Or use one piece

Every step is exported on its own.

```ts
import { parseSalary, parseLocation, classifyInternship, cleanHtml } from 'internowl-openjobs';

parseSalary('€45k–55k per year');
// { min: 45000, max: 55000, currency: 'EUR', period: 'year', raw: '€45k–55k per year' }

parseLocation('Remote - Toronto, ON');
// { city: 'Toronto', region: 'Ontario', regionCode: 'ON', country: 'Canada', countryCode: 'CA', ... }

classifyInternship({ title: 'Internship Program Manager' });
// { isInternship: false, confidence: 0, signals: ['title:intern', 'title:staff-role'] }

cleanHtml('<h2>Skills</h2><ul><li>SQL</li><li>Python</li></ul>');
// 'Skills\n\n- SQL\n- Python'
```

## What it does

| Area                 | What you get                                                                                                                                                                                                                     |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Greenhouse**       | `parseGreenhouse` reads Job Board API responses, unescapes the HTML content, converts pay ranges from cents, and reads workplace and employment type from custom metadata fields.                                                |
| **Lever**            | `parseLever` reads Postings API responses, stitches the description, lists and closing section together, and reads `salaryRange` and `workplaceType`.                                                                            |
| **Ashby**            | `parseAshby` reads job board API responses, including compensation components, postal addresses and secondary locations. Unlisted postings are skipped unless you ask for them.                                                  |
| **schema.org**       | `parseSchemaOrg` reads `JobPosting` JSON-LD from an object, a JSON string or a whole HTML page, including `@graph` documents and the shape variations found in the wild.                                                         |
| **Anything else**    | `parseGeneric` matches common field names (`job_title`, `companyName`, `date_posted`) and takes a `fieldMap` for the rest.                                                                                                       |
| **Salary**           | Ranges from text (`$50k-$70k`, `£15.20 ph`, `CHF 95’000`) or structured data, with ISO currency, pay period and `annualizeSalary`. Can find a pay range in a description without mistaking funding rounds for pay.               |
| **Location**         | City, region and country from free text, with US state, Canadian province and ISO country codes.                                                                                                                                 |
| **Classification**   | Remote, hybrid or onsite; employment type; internship detection that tells an intern from an intern-program manager.                                                                                                             |
| **Dates and expiry** | ISO 8601 output from ISO, epoch, `M/D/YYYY`, `D.M.YYYY` and prose dates. Expiry from the source, from "Apply by March 15" in the text, or from a time-to-live.                                                                   |
| **Text and URLs**    | HTML to readable plain text; URLs canonicalized with tracking parameters removed.                                                                                                                                                |
| **Duplicates**       | `dedupeListings` links listings by source id or canonical URL (when a second field agrees), fingerprint or near-identical title, tells you why, and keeps distinct openings with the same title apart by comparing descriptions. |
| **Validation**       | `validateListing` returns errors and warnings with stable codes. `findMissingFields` lists what a listing lacks.                                                                                                                 |
| **Export**           | `toJson` (array or NDJSON) and `toCsv` (RFC 4180, formula-safe).                                                                                                                                                                 |
| **Fetching**         | `fetchBoard` downloads one company's public board from the vendor's documented endpoint. One request, no retries, no redirects.                                                                                                  |

## How it fits together

```mermaid
flowchart LR
  subgraph Sources
    GH[Greenhouse JSON]
    LV[Lever JSON]
    AS[Ashby JSON]
    SO[schema.org JSON-LD or HTML]
    GN[Any records]
  end

  subgraph Parsers
    P1[parseGreenhouse]
    P2[parseLever]
    P3[parseAshby]
    P4[parseSchemaOrg]
    P5[parseGeneric]
  end

  GH --> P1
  LV --> P2
  AS --> P3
  SO --> P4
  GN --> P5

  P1 & P2 & P3 & P4 & P5 -->|ListingDraft| N[normalizeListing]

  subgraph Normalization
    N --> H[clean HTML]
    N --> S[salary and currency]
    N --> L[location]
    N --> C[workplace, employment, internship]
    N --> D[dates and expiry]
    N --> U[URLs]
  end

  H & S & L & C & D & U --> J[JobListing]
  J --> DD[dedupeListings]
  DD --> V[validateListing]
  V --> E[toJson / toCsv]
```

A parser's only job is to map its source's field names onto a loose
`ListingDraft`. Everything that makes listings comparable happens once, in
`normalizeListing`, so every source gets the same treatment. See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the details.

## Command line

The package installs an `openjobs` command.

```sh
# Normalize a file and print JSON
openjobs process board.json

# Mixed formats in, deduplicated CSV out
openjobs process greenhouse.json lever.json careers.html --format csv --output jobs.csv

# Read from a pipe
curl -s 'https://api.lever.co/v0/postings/YOUR_SITE?mode=json' | openjobs process --company "Your Company"

# Check a feed and fail the build if anything is wrong
openjobs validate board.json

# Download a public board and process it
openjobs fetch ashby YOUR_BOARD --format ndjson --report
```

All flags are described in [docs/CLI.md](docs/CLI.md).

## Examples

Runnable scripts live in [`examples/`](examples):

- [`basic.mjs`](examples/basic.mjs): a mixed batch through the whole pipeline.
- [`custom-feed.mjs`](examples/custom-feed.mjs): mapping an in-house feed with `fieldMap`.
- [`fetch-board.mjs`](examples/fetch-board.mjs): downloading one public board and listing its internships.

### Find internships that are still open

```ts
import { processBatch } from 'internowl-openjobs';

const { listings } = processBatch({ payload }, { dropExpired: true, defaultTtlDays: 90 });
const open = listings.filter((listing) => listing.isInternship);
```

### See what was merged, and why

```ts
import { dedupeListings } from 'internowl-openjobs';

const { unique, groups } = dedupeListings(listings, { keep: 'newest' });
for (const group of groups) {
  console.log(group.kept.title, '<-', group.duplicates.length, 'copies', group.reasons);
}
// Senior Data Engineer <- 2 copies [ 'same-fingerprint', 'same-url' ]
```

### Gate a feed on quality

```ts
import { validateListing } from 'internowl-openjobs';

const { valid, issues } = validateListing(listing, {
  requiredFields: ['title', 'url', 'company', 'locations'],
});
// issues: [{ field: 'salary', code: 'salary_no_currency', severity: 'warning', message: '...' }]
```

### Compare pay across periods and currencies

```ts
import { annualizeSalary, parseSalary } from 'internowl-openjobs';

annualizeSalary(parseSalary('$28 - $34 per hour')!);
// { min: 58240, max: 70720 }
```

## Options

Parsers, `normalizeListing` and `processBatch` share one options object. All
fields are optional.

| Option                         | Default      | Effect                                                                            |
| ------------------------------ | ------------ | --------------------------------------------------------------------------------- |
| `company`                      | none         | Company name for feeds that do not carry one (Lever and Ashby).                   |
| `now`                          | `new Date()` | The time used for expiry checks. Fix it for reproducible output.                  |
| `dayFirst`                     | `false`      | Read `03/04/2026` as 3 April rather than March 4.                                 |
| `defaultDollarCurrency`        | `'USD'`      | What a bare `$` means. `null` leaves the currency unset.                          |
| `inferSalaryPeriod`            | `true`       | Guess hourly or yearly from the amount when no period is stated.                  |
| `extractSalaryFromDescription` | `true`       | Look for a pay range in the description when there is no salary field.            |
| `scanDescriptionForWorkplace`  | `true`       | Use explicit statements such as "this role is fully remote".                      |
| `assumeOnsiteWhenLocated`      | `false`      | Treat a listing with a location and no other signal as onsite.                    |
| `detectDeadlineInText`         | `true`       | Read "Apply by ..." deadlines from the description.                               |
| `defaultTtlDays`               | off          | Expire listings this many days after posting when nothing else says.              |
| `keepDescriptionHtml`          | `true`       | Keep the HTML description on the listing.                                         |
| `maxDescriptionLength`         | none         | Truncate plain-text descriptions.                                                 |
| `includeUnlisted`              | `false`      | Keep Ashby postings marked `isListed: false`.                                     |
| `url`                          | `{}`         | URL canonicalization: `stripParams`, `keepParams`, `forceHttps`, `stripFragment`. |

`processBatch` adds `dedupe`, `validate`, `dropInvalid`, `dropExpired` and
`failFast`. The full reference is in [docs/API.md](docs/API.md).

## Errors

Records that cannot be read never throw. They come back in `errors` and the
rest of the payload is still parsed:

```ts
const { listings, errors } = parseLever(payload);
for (const error of errors) {
  console.warn(error.code, error.index, error.message);
  // PARSE_FAILED 3 Record 3 is string, expected an object
}
```

Things that make the whole call meaningless do throw, always as a subclass of
`OpenJobsError` with a stable `code`:

| Class             | `code`              | When                                                                                                                      |
| ----------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `InputError`      | `INVALID_INPUT`     | The payload is not JSON, is the wrong type, or an option is invalid.                                                      |
| `ParseError`      | `PARSE_FAILED`      | A record, or text that is neither JSON nor a page with JSON-LD, could not be read (collected, or thrown with `failFast`). |
| `ValidationError` | `VALIDATION_FAILED` | `assertValidListing` found error-level issues.                                                                            |
| `FetchError`      | `FETCH_FAILED`      | A board request failed; `status` holds the HTTP status.                                                                   |
| `RateLimitError`  | `RATE_LIMITED`      | The endpoint answered 429; `retryAfterSeconds` holds its hint.                                                            |

## Performance

Measured with `npm run bench` on Node.js 24.20, Windows 11, Intel Core Ultra 9
185H, single thread, median of five runs over synthetic listings with HTML
descriptions:

| Step                           | 11,000 listings | Throughput               |
| ------------------------------ | --------------- | ------------------------ |
| Full pipeline (`processBatch`) | 844 ms          | about 13,000 listings/s  |
| Parse and normalize only       | 622 ms          | about 17,700 listings/s  |
| Duplicate detection only       | 171 ms          | about 64,300 listings/s  |
| CSV export                     | 23 ms           | about 443,000 listings/s |

The full pipeline took 8.1 s for 110,000 listings on the same machine, so
time grows in step with input size. That holds for hostile input too: every
pattern is bounded, oversized fields are cut before matching, and duplicate
detection compares each listing with a fixed number of others. The test suite
checks this by timing inputs built to provoke slow matching.

Your numbers will differ. Run the benchmark on your own hardware before
relying on them.

## Scope and limits

OpenJobs is a parsing and normalization library. It is deliberately not a
scraper, a crawler or a jobs database.

- **Public, documented sources only.** `fetchBoard` calls the endpoints the
  vendors publish for public job boards. It makes one request per call, does
  not retry, and reports rate limiting to you. It will not get around logins,
  rate limits or bot protection, and patches that do will not be accepted.
- **English-first.** Deadline, workplace and employment phrases are English.
  Internship titles are recognized in a few other languages. Text in any
  script passes through intact.
- **Heuristics, stated plainly.** Classification uses rules, not a model. When
  the evidence is thin the answer is `unknown` or `null` rather than a guess.
- **Two-letter codes are read as states first.** `Wilmington, DE` is Delaware.
  A short built-in list of large cities abroad is the exception: `Berlin, DE`
  is Germany. For any other city, write the country name (`Leipzig, Germany`).
- **`descriptionHtml` is not sanitized.** It is the source's HTML. Sanitize it
  before putting it in a page.
- **`title`, `company` and `descriptionText` are plain text, not safe HTML.**
  Source text such as `&lt;b&gt;` is decoded to the characters `<b>`.
  HTML-escape these fields on output like any other text.
- **Listing ids are unique only when the source supplies ids.** Without one,
  `id` is built from the fingerprint, which two listings can share.
- **Company names for Lever and Ashby** come from the board's URL slug unless
  you pass `company`, because those feeds do not include one.

More in [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

## Documentation

- [API reference](docs/API.md)
- [Command-line reference](docs/CLI.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Roadmap](ROADMAP.md)
- [Changelog](CHANGELOG.md)

## Contributing

Contributions are welcome, and parsers for more public job feeds are
especially useful. Each one is a small, self-contained piece of work.
[CONTRIBUTING.md](CONTRIBUTING.md) explains how to set up, what the ground
rules are, and how to add a parser. Please read the
[Code of Conduct](CODE_OF_CONDUCT.md), and report security problems privately
as described in [SECURITY.md](SECURITY.md).

## About

OpenJobs is maintained by John Murno, who builds
[InternOwl](https://theinternowl.com), an internship search site. It was
written from scratch as a standalone library and shares no code with that
site.

Greenhouse, Lever and Ashby are trademarks of their respective owners. This
project is not affiliated with or endorsed by them.

## License

[MIT](LICENSE)
