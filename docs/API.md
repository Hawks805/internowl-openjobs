# API reference

Everything is a named export of `internowl-openjobs`. The package ships ESM,
CommonJS and type declarations.

```ts
import { processBatch } from 'internowl-openjobs'; // ESM / TypeScript
const { processBatch } = require('internowl-openjobs'); // CommonJS
```

- [The `JobListing` shape](#the-joblisting-shape)
- [Pipeline](#pipeline)
- [Parsers](#parsers)
- [Processing options](#processing-options)
- [Salary and currency](#salary-and-currency)
- [Location](#location)
- [Classification](#classification)
- [Duplicates](#duplicates)
- [Validation](#validation)
- [Export](#export)
- [Fetching public boards](#fetching-public-boards)
- [Utilities](#utilities)
- [Errors](#errors)
- [Exported types](#exported-types)

## The `JobListing` shape

Every parser returns listings in this shape. Missing values are `null` (or an
empty array, or `'unknown'`), never `undefined`.

```ts
interface JobListing {
  id: string; // '<source>:<sourceId>', or '<source>:<fingerprint>' without an id (see below)
  source: 'greenhouse' | 'lever' | 'ashby' | 'schema-org' | 'generic';
  sourceId: string | null;
  title: string; // plain text; '' when the source had none
  company: string | null;
  department: string | null;
  team: string | null;
  locations: JobLocation[];
  workplaceType: 'remote' | 'hybrid' | 'onsite' | 'unknown';
  employmentType:
    | 'full_time'
    | 'part_time'
    | 'contract'
    | 'temporary'
    | 'internship'
    | 'volunteer'
    | 'per_diem'
    | 'other'
    | 'unknown';
  isInternship: boolean;
  salary: Salary | null;
  descriptionHtml: string | null; // the source's HTML, not sanitized
  descriptionText: string | null; // readable plain text, not safe HTML
  url: string | null; // canonicalized
  applyUrl: string | null;
  postedAt: string | null; // ISO 8601, UTC
  updatedAt: string | null;
  expiresAt: string | null;
  fingerprint: string; // hash of company + title + first location
}

interface JobLocation {
  raw: string; // as the source wrote it
  city: string | null;
  region: string | null; // 'Texas'
  regionCode: string | null; // 'TX' (US states and Canadian provinces)
  country: string | null; // 'United States'
  countryCode: string | null; // 'US' (ISO 3166-1 alpha-2)
}

interface Salary {
  min: number | null; // major units: dollars, not cents
  max: number | null;
  currency: string | null; // ISO 4217
  period: 'hour' | 'day' | 'week' | 'month' | 'year' | null;
  raw?: string; // present when read from free text
}
```

`id` is unique only when the source supplies ids. Two listings without a
`sourceId` that share a company, title and first location get the same `id`.

`title`, `company` and `descriptionText` are plain text, not safe HTML. Text
that the source wrote as `&lt;b&gt;` comes out as the characters `<b>`, so
HTML-escape these fields on output like any other text.

## Pipeline

### `processBatch(inputs, options?)`

Runs parse, normalize, dedupe and validate over one or more payloads.

```ts
function processBatch(inputs: BatchInput | BatchInput[], options?: BatchOptions): BatchResult;

interface BatchInput {
  payload: unknown; // parsed JSON, a JSON string, or HTML
  source?: SourceName | 'auto'; // default 'auto'
  company?: string; // overrides options.company for this input
  label?: string; // shown in error reports
}
```

`BatchOptions` is every [processing option](#processing-options), the
`fieldMap` of [`parseGeneric`](#parsegenericpayload-options), and:

| Option        | Default | Effect                                                                                        |
| ------------- | ------- | --------------------------------------------------------------------------------------------- |
| `dedupe`      | `true`  | `false` to keep duplicates, or a [`DedupeOptions`](#dedupelistingslistings-options) object.   |
| `validate`    | `true`  | `false` to skip validation, or a [`ValidateOptions`](#validatelistinglisting-options) object. |
| `dropInvalid` | `false` | Leave listings with error-level issues out of `listings`.                                     |
| `dropExpired` | `false` | Leave expired listings out of `listings`.                                                     |
| `failFast`    | `false` | Throw on the first failure instead of collecting it.                                          |

```ts
interface BatchResult {
  listings: JobListing[];
  duplicates: DuplicateGroup[]; // what was merged and why
  reports: { id: string; issues: ValidationIssue[] }[]; // listings with findings
  errors: { input: number; label: string | null; error: OpenJobsError }[];
  stats: {
    inputs: number; // payloads given
    parsed: number; // listings parsed, before filtering
    failed: number; // unreadable records plus payloads that failed outright
    skipped: number; // records left out on purpose (unlisted postings)
    duplicatesRemoved: number;
    invalid: number; // listings with an error-level issue
    expired: number;
    output: number; // listings.length
    durationMs: number;
  };
}
```

Duplicates are removed before validation, so `invalid` and `expired` count
unique listings. `invalid` and `expired` are counted whether or not the
matching `drop` option is set.

### `parseListings(payload, source?, options?)`

Parses one payload with the named parser, or the detected one for `'auto'`
(the default). Returns the parser's [`ParseResult`](#parsers) plus `source`,
the format that was used. Throws `OpenJobsError` with code
`UNSUPPORTED_SOURCE` for an unknown name.

### `detectSource(payload)`

Returns the `SourceName` a payload appears to be, from its shape and field
names. A string that does not start with `[` or `{` is taken to be HTML
(`'schema-org'`). Lever is recognized by `hostedUrl`, or by `text` with a
`categories` object and one of `descriptionPlain`, `applyUrl`, `createdAt` or
`lists`. Ashby is recognized by `apiVersion` with `jobs`, or by `jobUrl` with
one of `isListed`, `descriptionHtml` or `publishedAt`. Anything unrecognized
is `'generic'`.

### `SOURCE_NAMES`

`['greenhouse', 'lever', 'ashby', 'schema-org', 'generic']`.

## Parsers

Every parser has the same signature and result:

```ts
function parseX(payload: unknown, options?: ProcessingOptions): ParseResult;

interface ParseResult {
  listings: JobListing[];
  errors: ParseError[]; // one per unreadable record; `index` says which
  skipped: number; // records left out on purpose
}
```

`payload` may be parsed JSON or a JSON string. A parser throws `InputError`
only when the payload as a whole is unusable. A record that is not an object
becomes a `ParseError` and the rest are still parsed. A record with missing
fields still becomes a listing; run [`validateListing`](#validatelistinglisting-options)
to find out what is missing.

### `parseGreenhouse(payload, options?)`

Reads the [Greenhouse Job Board API](https://docs.greenhouse.io/job-board.html):
the `{ jobs: [...] }` response of `GET /v1/boards/{board}/jobs`, a bare array
of jobs, or one job.

- Request `?content=true` to get descriptions and departments, and
  `&pay_transparency=true` to get `pay_input_ranges`.
- `content` is entity-escaped HTML; it is unescaped before use.
- Pay ranges are converted from cents. The feed has no interval field, so the
  period is read from the range's title ("Annual Base Salary Range") and
  otherwise inferred from the amount.
- Workplace and employment type are read from custom `metadata` fields whose
  names look like "Workplace Type" or "Employment Type", when present.
- `offices` are used for location only when the job has no `location.name`.

### `parseLever(payload, options?)`

Reads the [Lever Postings API](https://github.com/lever/postings-api): the
array from `GET /v0/postings/{site}?mode=json`, or one posting.

- The description is assembled from `description`, each entry of `lists`, and
  `additional`.
- `salaryRange` is used when present, otherwise `salaryDescription` is parsed
  as text.
- `country` fills in the country of the primary location when its text does
  not name one, and replaces a state guess when the code matches: `Haifa, IL`
  with `country: 'IL'` is Israel, not Illinois.
- The feed has no company name. The board slug in `hostedUrl` is used
  (`northwind-labs` becomes `Northwind Labs`); pass `options.company` for the
  real name.

### `parseAshby(payload, options?)`

Reads the [Ashby job posting API](https://developers.ashbyhq.com/docs/public-job-posting-api):
`{ jobs: [...] }` from `GET /posting-api/job-board/{board}`, a bare array, or
one job.

- Request `?includeCompensation=true` to get pay data. The salary component
  is taken from `summaryComponents`, then from the first compensation tier,
  then parsed from the summary text.
- Postings with `isListed: false` are skipped and counted in `skipped` unless
  `includeUnlisted` is set.
- `isRemote` is true for hybrid roles too, so it is used only when
  `workplaceType` is absent.
- Both the documented flat `address` and the nested `address.postalAddress`
  seen in live responses are accepted.
- Like Lever, the feed has no company name; pass `options.company`.

### `parseSchemaOrg(payload, options?)`

Reads schema.org [`JobPosting`](https://schema.org/JobPosting) structured
data. `payload` may be a JobPosting object, an array of them, any JSON-LD
document containing them (`@graph`, `ItemList`, `mainEntity`), a JSON string,
or the HTML of a page, in which case every `application/ld+json` script is
read.

Unlike the other parsers it does not throw on invalid JSON: a broken JSON-LD
block on a page is common, so it is reported in `errors` and the other blocks
are still read. A string that is neither JSON nor HTML containing
`application/ld+json` scripts also yields one `ParseError` instead of an empty
result.

Handles `employmentType` as a string or list, `baseSalary` as a number,
string, `MonetaryAmount` or `QuantitativeValue`, `addressCountry` as a string
or `Country` node, several `jobLocation` entries, `jobLocationType:
'TELECOMMUTE'`, and `applicantLocationRequirements` for remote roles.

### `extractJsonLd(html)`

Returns `{ blocks, errors }`: the parsed content of every
`application/ld+json` script in a page, and a `ParseError` for each block
that was not valid JSON.

### `parseGeneric(payload, options?)`

Normalizes records that do not come from a supported system. `payload` may be
an array of records, a wrapper object with a `jobs`, `data`, `results`,
`items`, `listings`, `postings` or `records` array, one record, or a JSON
string.

Field names are matched against built-in aliases after lowercasing and
removing `_`, `-` and spaces, so `Job Title`, `job_title` and `jobTitle` all
work. Among others: `title`/`position`/`role`; `company`/`employer`/
`organization`; `location`/`city`+`state`+`country`; `description`/`details`/
`content`; `url`/`link`; `date_posted`/`published_at`/`created_at`;
`deadline`/`closing_date`/`valid_through`; `salary`/`pay`/`compensation` or
`salary_min`+`salary_max`+`currency`+`salary_period`; `job_type`/
`employment_type`; `workplace_type`; `remote`.

Use `fieldMap` for names the aliases do not cover. Each entry is a key or dot
path, or a list tried in order. A field you map is read only from your paths.

```ts
parseGeneric(records, {
  fieldMap: {
    title: 'headline',
    company: 'employer.label',
    location: ['where', 'office'],
    salary: 'pay',
  },
});
```

Mappable fields: `id`, `title`, `company`, `department`, `team`, `location`,
`city`, `region`, `country`, `description`, `url`, `applyUrl`, `postedAt`,
`updatedAt`, `expiresAt`, `salary`, `salaryMin`, `salaryMax`,
`salaryCurrency`, `salaryPeriod`, `employmentType`, `workplaceType`, `remote`.

### `normalizeListing(draft, options?)`

Turns a `ListingDraft` into a `JobListing`. This is what every parser calls,
and what you call to add a source of your own:

```ts
import { normalizeListing } from 'internowl-openjobs';

const listing = normalizeListing({
  source: 'generic',
  sourceId: row.id,
  title: row.name,
  company: 'Acme',
  locations: [row.place], // strings, or { city, region, country }
  salary: row.pay, // text, or { min, max, currency, period, minorUnits }
  descriptionHtml: row.body,
  url: row.link,
  postedAt: row.created,
  employmentHint: row.kind,
  workplaceHint: row.mode,
});
```

It never throws on missing data. Oversized input is cut before it is
processed: one-line fields (title, company, department, team) at 1,000
characters, salary text at 400, location text at 300, and descriptions at
2,000,000.

## Processing options

Accepted by every parser, `normalizeListing`, `parseListings` and
`processBatch`.

| Option                         | Type             | Default      | Effect                                                                                            |
| ------------------------------ | ---------------- | ------------ | ------------------------------------------------------------------------------------------------- |
| `company`                      | `string`         | none         | Company name when the source has none. For Lever and Ashby it replaces the slug-derived name.     |
| `now`                          | `Date`           | `new Date()` | Time used for expiry and future-date checks.                                                      |
| `dayFirst`                     | `boolean`        | `false`      | Read `03/04/2026` as 3 April. A first number above 12 is always a day.                            |
| `defaultDollarCurrency`        | `string \| null` | `'USD'`      | Currency of a bare `$`.                                                                           |
| `inferSalaryPeriod`            | `boolean`        | `true`       | Without a stated period: 500 or less is hourly, 10,000 or more is yearly, between is left `null`. |
| `extractSalaryFromDescription` | `boolean`        | `true`       | Use `findSalaryInText` on the description when no salary field exists.                            |
| `scanDescriptionForWorkplace`  | `boolean`        | `true`       | Read explicit workplace statements from the description.                                          |
| `assumeOnsiteWhenLocated`      | `boolean`        | `false`      | A location with no other signal means onsite.                                                     |
| `detectDeadlineInText`         | `boolean`        | `true`       | Read "Apply by ..." deadlines from the description.                                               |
| `defaultTtlDays`               | `number`         | off          | Expire listings this many days after `postedAt` when no expiry is known.                          |
| `keepDescriptionHtml`          | `boolean`        | `true`       | Keep `descriptionHtml`. Turning it off roughly halves memory for large batches.                   |
| `maxDescriptionLength`         | `number`         | none         | Truncate `descriptionText`.                                                                       |
| `includeUnlisted`              | `boolean`        | `false`      | Keep Ashby postings with `isListed: false`.                                                       |
| `url`                          | `UrlOptions`     | `{}`         | Passed to [`normalizeUrl`](#normalizeurlinput-options).                                           |

## Salary and currency

### `parseSalary(text, options?)`

Reads a pay range from a short string. Returns a `Salary` or `null` when
there is no amount.

| Input                          | Result                       |
| ------------------------------ | ---------------------------- |
| `'$50,000 - $70,000'`          | 50000 to 70000 USD per year  |
| `'50-70k USD'`                 | 50000 to 70000 USD per year  |
| `'$18.50 - $22.75 per hour'`   | 18.5 to 22.75 USD per hour   |
| `'€45.000 - €55.000 pro Jahr'` | 45000 to 55000 EUR per year  |
| `'45 000 € - 55 000 € par an'` | 45000 to 55000 EUR per year  |
| `'£15.20 ph'`                  | 15.2 GBP per hour            |
| `'CHF 95’000 – 110’000'`       | 95000 to 110000 CHF per year |
| `'₹12,00,000 per annum'`       | 1200000 INR per year         |
| `'Up to $80,000'`              | max 80000, min `null`        |
| `'$65,000+'`                   | min 65000, max `null`        |
| `'Competitive'`                | `null`                       |

A single amount sets `min` and `max` to the same value. Reversed ranges are
swapped. Mentions of 401(k), percentages and "hours per week" are ignored.

- Two numbers form a range only when a dash, "to", "and" or "through" joins
  them and they are within a factor of 10 of each other, so the 2 in
  `$65,000 per year (2 openings)` and the 7 in `Grade 7 - $45,000` are not
  part of a range.
- A number glued to letters (`W2`, `L4`, `FY2026`) is not an amount.
- The period named nearest after the amount wins. `$18.125/hour` is 18.13.
- `50000USD`, `USD50000` and `$25hr` are read without a space. `12 LPA` and
  `18 lakh` are multiplied by 100,000.
- A number below 1,000 with no currency and no period (`7-8 figures`) returns
  `null`.

Options: `inferPeriod` (default `true`) and `defaultDollarCurrency` (default
`'USD'`).

### `normalizeSalary(input)`

Normalizes a structured salary: `{ min, max, currency, period, minorUnits }`.
Amounts may be numbers or numeric strings. `minorUnits: true` divides by 100.
`period` accepts any string [`normalizePeriod`](#normalizeperiodvalue)
understands. Returns `null` when there is no positive amount.

### `findSalaryInText(text, options?)`

Finds a pay range inside long text such as a description. It accepts only a
currency-marked range or a currency-marked amount followed by a pay period,
requires a pay word ("salary", "compensation", "pay"...) before it when no
period is stated, and rejects amounts that are implausible as pay. It skips
amounts followed by words such as budget, revenue, bonus, reimbursement,
tuition, funding, allowance, or a housing, travel or relocation stipend, and
amounts that closely follow budget, revenue, bonus, reimbursement, tuition,
funding or allowance. Returns the first match or `null`.

### `normalizePeriod(value)`

Maps `YEAR`, `per-year-salary`, `1 YEAR`, `annually`, `hourly`, `per month`
and similar to a `SalaryPeriod`, or `null`. Periods with no equivalent
(`biweekly`, `bi-weekly`, `fortnightly`, `semi-monthly`) are `null`.

### `inferPeriod(amount)`

`'hour'` for amounts up to 500, `'year'` from 10,000, otherwise `null`.

### `annualizeSalary(salary, options?)`

Returns `{ min, max }` scaled to a year, or `null` when the salary has no
period. Options: `hoursPerWeek` (40), `daysPerWeek` (5), `weeksPerYear` (52).

### `detectCurrency(text, options?)`

Returns the ISO 4217 code a piece of text is written in, or `null`. An
explicit code (`CAD`) wins over a symbol; a prefixed dollar (`C$`, `CA$`,
`A$`, `S$`, `R$`, `US$`, `HK$`) wins over a bare `$`. Codes and prefixes are
case-sensitive, and a prefix must touch the `$`: `a $25/hr rate` and
`San Diego, CA $80,000` are US dollars.

### `normalizeCurrencyCode(value)` and `CURRENCY_CODES`

Uppercases and checks a code from structured data, falling back to symbol
detection. `CURRENCY_CODES` is the list of codes recognized in free text.

## Location

### `parseLocation(text)`

Splits a free-text location into a `JobLocation`.

| Input                           | city          | regionCode | countryCode |
| ------------------------------- | ------------- | ---------- | ----------- |
| `'San Francisco, CA'`           | San Francisco | CA         | US          |
| `'New York, NY 10001'`          | New York      | NY         | US          |
| `'Toronto, ON, CA'`             | Toronto       | ON         | CA          |
| `'London, UK'`                  | London        |            | GB          |
| `'Bengaluru, Karnataka, India'` | Bengaluru     |            | IN          |
| `'Remote - Austin, TX'`         | Austin        | TX         | US          |
| `'Remote, US'`                  |               |            | US          |
| `'Texas'`                       |               | TX         | US          |
| `'Wilmington, DE'`              | Wilmington    | DE         | US          |
| `'Berlin, DE'`                  | Berlin        |            | DE          |
| `'Remote'`                      |               |            |             |

Rules worth knowing:

- A two-letter code after a city is a US state or Canadian province before it
  is a country, so `Wilmington, DE` is Delaware. In a three-part location the
  last part is the country (`Toronto, ON, CA`, `Leipzig, Saxony, DE`).
- A short built-in list of large cities outside the United States settles the
  ambiguous codes: `Berlin, DE` is Germany, `Tel Aviv, IL` Israel,
  `Toronto, CA` Canada and `Bangalore, IN` India. For a city that is not on
  the list, write the country name or use three parts.
- A code after a comma may be in any case (`austin, tx`). A code on its own
  must be capitals, because `or` and `in` are words.
- Workplace words, parentheses, percentages (`100%`) and US, Canadian and UK
  postal codes are removed first.
- `EU`, `EMEA`, `APAC`, `LATAM`, "Anywhere" and "Worldwide" are not places.
- Text beyond 300 characters is ignored.
- An unrecognized region is kept as text in `region` with no `regionCode`.

### `normalizeLocation(input)`

Takes a string or `{ raw?, city?, region?, country? }` (as Ashby and
schema.org provide) and returns a `JobLocation`.

### `splitLocations(text)`

Splits `'New York, NY; London, UK'` or `'Austin, TX | Remote'` into separate
places. Splits on `;`, `|`, `•`, line breaks, and `/` or the word `or` with a
space on each side. It does not split on commas.

### `formatLocation(location)`

Renders `City, ST, CC`, or the raw text when nothing was recognized.

### `resolveCountry(value)`

Looks up a country by name or code and returns `{ code, name }` or `null`.

## Classification

### `classifyWorkplace(signals, options?)`

```ts
classifyWorkplace({ hint, remote, title, location, description });
// 'remote' | 'hybrid' | 'onsite' | 'unknown'
```

Signals are used in order of reliability: the source's own value (`hint`),
its remote flag, words in the title and location, then explicit statements in
the description ("this role is fully remote", "three days per week in the
office"). A passing mention of "remote" in a description does not count.
When hybrid and remote both appear, the answer is hybrid.

- "Not remote" or "Remote: No" rules remote out without saying what applies,
  so the answer is `unknown` unless the same text also says on-site.
- Negated statements ("this role is not fully remote", "we do not offer a
  hybrid schedule") are not matched.
- "5 days a week in the office" is onsite, not hybrid.
- Phrases that name a subject are ignored in titles and locations: "Remote
  Sensing", "Hybrid Cloud", "Home-Based Care".

Options: `scanDescription` (default `true`), `assumeOnsiteWhenLocated`
(default `false`).

### `classifyEmploymentType(signals)`

```ts
classifyEmploymentType({ hint, title, description });
```

`hint` may be a string or a list. Understands schema.org constants
(`FULL_TIME`, `CONTRACTOR`, `INTERN`), Ashby's values (`FullTime`), and free
text ("Regular Full Time (Salary)"). When several types are given the most
specific wins: internship, volunteer, per diem, contract, temporary,
part-time, full-time.

Without a usable hint the title is read, more cautiously. Contract,
temporary, volunteer and consultant count only inside a label: "(Contract)",
"- Temporary", "| Part-Time". Unambiguous phrases count anywhere: freelance,
1099, "6 month contract", seasonal, part-time, full-time, per diem.
"Contract Specialist" and "Senior Consultant" are `unknown`.

### `classifyInternship(signals)` and `isInternship(signals)`

```ts
classifyInternship({ title, employmentHint, description });
// { isInternship: boolean, confidence: number, signals: string[] }
```

The title and the source's employment type decide. Recognized: intern,
internship, co-op, apprentice, summer analyst or associate, working student,
Werkstudent, Praktikum, stagiaire, placement year, student researcher.
"Co-op" counts only at the start or end of a title or before a
student-programme word ("Co-op Student", "Co-op Program"), so "Food Co-op
Cashier" is not an internship.

Titles for people who run intern programs ("Internship Program Manager",
"Head of Internships", "Recruiter, Interns & New Grads") are not internships,
even when the source labels them so. Description wording ("currently enrolled", "graduating in") raises
confidence but never decides alone. `signals` lists the rules that fired.

### `detectExpiration(signals, options?)`

```ts
detectExpiration({ explicit, text, postedAt }, { now, defaultTtlDays, dayFirst });
// { expiresAt: string | null, isExpired: boolean, basis: 'explicit' | 'text' | 'ttl' | null }
```

Uses, in order: the source's expiry; a deadline stated in the text; a
time-to-live from `postedAt`. Recognized phrasings include "Apply by",
"Applications close on", "Application deadline:", "Closing date:", "Open
until" and "accepted through", followed by a day written as a month name and
day, `YYYY-MM-DD`, `M/D/YYYY` or `D.M.YYYY`. A month and year alone ("Apply by
May 2026") is not read as a date.

A date with no time of day means the end of that day (`23:59:59Z`), so a
listing is still open on its last day. A deadline with no year ("Apply by
March 15") resolves to the first such date on or after the posting date.
With no posting date it resolves to the occurrence nearest to `now`, so a
deadline that passed last week is expired rather than a year away.

### `isExpired(listing, now?)`

True when `listing.expiresAt` is in the past.

## Duplicates

### `dedupeListings(listings, options?)`

```ts
interface DedupeResult {
  unique: JobListing[]; // input order preserved
  groups: { kept: JobListing; duplicates: JobListing[]; reasons: DuplicateReason[] }[];
  removed: number;
}
```

Two listings are linked when any of these holds:

| Reason             | Meaning                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| `same-source-id`   | Same `source`, `sourceId` and company, and the title or the `url` also matches.                                 |
| `same-url`         | Same canonical `url`, and the title or the source id also matches.                                              |
| `same-fingerprint` | Same company, title and first location after normalization ("Sr." equals "Senior", "Acme, Inc." equals "ACME"). |
| `similar-title`    | Same company and location, and titles that differ only by filler words, a workplace label or a plural ending.   |

For `similar-title`, the filler words are a, an, the, of, for, in, at, team,
role, position and opening. The workplace labels are bracketed or trailing
ones: "(Remote)", "[Hybrid]", "- Remote", "(m/f/d)". "Account Managers
(Remote)" matches "Account Manager".

Safeguards against merging different jobs:

- An id or a URL alone links nothing: feeds from different employers number
  their jobs alike, and some feeds give every job the careers-page URL.
- Any other difference in a title keeps listings apart: "Engineer II" and
  "Engineer III", "Platform" and "Infrastructure", "East" and "West", a
  one-letter spelling difference, or a different word order.
- An internship is never merged with a non-internship by title similarity.
- When a match rests on company, title and location alone and both listings
  have descriptions that are clearly different, they are treated as separate
  openings.
- Two listings from the same source with different source ids are merged on
  company, title and location only when both have descriptions and the
  descriptions agree.
- Listings with no company are linked only by id or URL.
- At most 16 distinct jobs are tracked per title, which bounds the work.

| Option                 | Default           | Effect                                                                                       |
| ---------------------- | ----------------- | -------------------------------------------------------------------------------------------- |
| `keep`                 | `'most-complete'` | Which copy survives: `'most-complete'`, `'first'` or `'newest'`.                             |
| `fuzzy`                | `true`            | Allow `similar-title` matches.                                                               |
| `descriptionThreshold` | `0.75`            | Minimum description similarity (0 to 1) for content-based matches. `0` ignores descriptions. |

### `areDuplicates(a, b, options?)`

True when `dedupeListings([a, b])` would merge the two.

### `computeFingerprint(listing)`, `normalizeCompanyName(name)`, `normalizeTitle(title)`

The building blocks of the fingerprint, exported for building your own keys.
`normalizeCompanyName` removes legal-form words (Inc, LLC, Ltd, GmbH, Group...)
only from the end of a name, so "SA Health" keeps its "SA".

## Validation

### `validateListing(listing, options?)`

```ts
interface ValidationResult {
  valid: boolean; // no error-level issues
  issues: { field: string; code: string; severity: 'error' | 'warning'; message: string }[];
}
```

| Code                                                         | Severity         | Meaning                                                     |
| ------------------------------------------------------------ | ---------------- | ----------------------------------------------------------- |
| `missing_<field>`                                            | error or warning | A required (error) or recommended (warning) field is empty. |
| `title_not_text`                                             | error            | The title has no letters or digits.                         |
| `title_too_long`                                             | warning          | Longer than `maxTitleLength`.                               |
| `invalid_url`, `invalid_applyUrl`                            | error            | Not an absolute http(s) URL.                                |
| `invalid_postedAt`, `invalid_updatedAt`, `invalid_expiresAt` | error            | Not a parseable date.                                       |
| `expires_before_posted`                                      | error            | Expiry is earlier than the posting date.                    |
| `posted_in_future`                                           | warning          | Posting date is more than a day ahead of `now`.             |
| `expired`                                                    | warning          | The listing has expired.                                    |
| `description_too_short`                                      | warning          | Shorter than `minDescriptionLength`.                        |
| `description_contains_html`                                  | warning          | Tags remain in the plain text.                              |
| `salary_min_above_max`, `salary_negative`                    | error            | Contradictory amounts.                                      |
| `salary_empty`, `salary_no_currency`, `salary_no_period`     | warning          | Incomplete salary.                                          |
| `salary_implausible`                                         | warning          | Outside 1,000 to 10,000,000 a year once annualized.         |
| `salary_range_too_wide`                                      | warning          | Maximum is more than ten times the minimum.                 |
| `internship_type_mismatch`                                   | warning          | Flagged as an internship with another employment type.      |

| Option                 | Default                                                   |
| ---------------------- | --------------------------------------------------------- |
| `requiredFields`       | `['title', 'url']`                                        |
| `recommendedFields`    | `['company', 'locations', 'descriptionText', 'postedAt']` |
| `minDescriptionLength` | `80`                                                      |
| `maxTitleLength`       | `150`                                                     |
| `flagExpired`          | `true`                                                    |
| `now`                  | `new Date()`                                              |

Checkable fields: `title`, `company`, `locations`, `descriptionText`, `url`,
`applyUrl`, `postedAt`, `expiresAt`, `salary`, `employmentType`,
`workplaceType`, `department`, `sourceId`.

### `assertValidListing(listing, options?)`

Throws `ValidationError` (with `details.issues`) when the listing has
error-level issues.

### `findMissingFields(listing, fields?)`

Returns the checkable fields that are empty. With no list, checks all of them.

## Export

### `toJson(listings, options?)`

| Option     | Default | Effect                                         |
| ---------- | ------- | ---------------------------------------------- |
| `pretty`   | `false` | Indent with two spaces.                        |
| `ndjson`   | `false` | One object per line, each ending in a newline. |
| `omitHtml` | `false` | Write `descriptionHtml` as `null`.             |

### `toCsv(listings, options?)`

Writes RFC 4180 CSV.

| Option             | Default               | Effect                                                                                                                                                    |
| ------------------ | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `columns`          | `DEFAULT_CSV_COLUMNS` | Columns and their order.                                                                                                                                  |
| `delimiter`        | `','`                 | One character.                                                                                                                                            |
| `eol`              | `'\r\n'`              | Line ending.                                                                                                                                              |
| `header`           | `true`                | Write the header row.                                                                                                                                     |
| `bom`              | `false`               | Start with a UTF-8 byte order mark, which Excel needs to detect UTF-8.                                                                                    |
| `sanitizeFormulas` | `true`                | Prefix text cells that start with a tab or carriage return, or with `=`, `+`, `-` or `@` after any leading whitespace or zero-width characters, with `'`. |

Columns: `id`, `source`, `source_id`, `title`, `company`, `department`,
`team`, `locations`, `city`, `region`, `country`, `workplace_type`,
`employment_type`, `is_internship`, `salary_min`, `salary_max`,
`salary_currency`, `salary_period`, `url`, `apply_url`, `posted_at`,
`updated_at`, `expires_at`, `fingerprint`, and `description` (not in the
default set).

`locations` holds every location joined with `|` with a space on each side
(`Austin, TX, US | London, GB`); `city`, `region` and `country` describe the
first one. Throws `InputError` for an unknown column, including inherited
names such as `constructor`, or an invalid delimiter.

## Fetching public boards

### `fetchBoard(source, board, options?)`

Downloads one company's public job board and resolves to the parsed JSON.

```ts
const payload = await fetchBoard('greenhouse', 'your-board', {
  userAgent: 'my-app/1.0 (me@example.com)',
});
const { listings } = processBatch({ payload, source: 'greenhouse' });
```

`source` is `'greenhouse'`, `'lever'`, `'lever-eu'` or `'ashby'`. `board` is
the company's board token, limited to letters, digits, dots, hyphens and
underscores.

| Option            | Default                                      | Effect                                            |
| ----------------- | -------------------------------------------- | ------------------------------------------------- |
| `fetch`           | global `fetch`                               | The implementation to use.                        |
| `timeoutMs`       | `15000`                                      | Abort after this long. Must be a positive number. |
| `maxResponseSize` | `67108864` (64 MiB)                          | Refuse a response longer than this.               |
| `userAgent`       | names this library and its GitHub repository | Sent as `User-Agent`. Identify your application.  |
| `signal`          | none                                         | An `AbortSignal` to cancel with.                  |

It makes exactly one request, never retries and does not follow redirects.
It rejects with `RateLimitError` on HTTP 429 (`retryAfterSeconds` carries the
server's hint), and with `FetchError` for a missing board (404), another HTTP
error, a redirect, a network failure, a timeout, a response over
`maxResponseSize`, or a body that is not JSON. A `timeoutMs` that is not a
positive number rejects with `InputError`.

The option types `FetchLike`, `FetchResponseLike` and `AbortSignalLike`
describe the parts of the Fetch API that are used. The global `fetch` and
`AbortSignal` satisfy them, and the declarations need neither the DOM library
nor `@types/node`.

If you fetch many boards, do it one at a time with a pause between requests,
and stop when you are rate limited.

### `buildBoardUrl(source, board)`

Returns the endpoint `fetchBoard` would call. Throws `InputError` for an
invalid board name or source.

## Utilities

### `cleanHtml(html, options?)`

Converts HTML to readable plain text. Scripts, styles and comments are
dropped with their contents; block elements become blank lines; `<br>`
becomes a line break; list items become `- ` bullets; entities are decoded;
whitespace is tidied. Entity-escaped HTML is unescaped first. Options:
`bullet` (default `'- '`), `maxLength`.

- Only recognized HTML element names are treated as tags, so `List<String>`
  and `<jobs@acme.test>` stay in the text.
- A `>` inside a quoted attribute does not end the tag.
- Nested `<svg>`, `<object>` and `<template>` elements are dropped whole.
- An unclosed `<script>` or `<style>` swallows the rest of the input.
- Stripping repeats until nothing changes, so `<<b>script>` cannot reassemble
  into a tag.

The result is plain text for reading and searching, not safe HTML. Text that
was entity-escaped in the source, such as `&lt;b&gt;`, comes out as the
characters `<b>`. HTML-escape the result before inserting it into a page.

### `decodeEntities(text)` and `containsHtml(text)`

Decode named and numeric entities; test whether a string contains a
recognized HTML tag.

### `toIsoDate(value, options?)` and `toIsoDay(value, options?)`

Convert a date in any supported form to an ISO 8601 UTC string
(`2026-03-04T00:00:00.000Z`) or to its day (`2026-03-04`). Return `null` for
anything unrecognized or impossible, such as 30 February.

Accepted: `Date`; epoch seconds or milliseconds as numbers or digit strings;
ISO 8601 with or without time and offset (`+01:00`, `+0100` or `+01`);
`M/D/YYYY` and `M-D-YYYY` (or day first with `dayFirst`); `YYYY/M/D`;
`D.M.YYYY`; `March 4, 2026`; `4 March 2026`; `5-Jan-2026`; any of these after
a leading weekday; RFC 2822 strings that state their zone next to a time of
day. Values with no zone are read as UTC, so results do not depend on the
machine.

Offsets beyond ±14:00, years before 1990 or after 2100, and strings longer
than 100 characters return `null`.

### `normalizeUrl(input, options?)`

Returns a canonical http(s) URL or `null`: host lowercased, default port and
fragment removed (routing fragments `#/…` and `#!/…` are always kept),
tracking parameters removed (`utm_*`, `gclid`, `fbclid`,
`gh_src`, `lever-source` and others), remaining parameters sorted, duplicate
and trailing slashes collapsed. `gh_jid` is kept because it selects the job
on embedded Greenhouse boards.

Options: `stripParams`, `keepParams`, `forceHttps` (default `false`),
`stripFragment` (default `true`). A bare `example.com/path` or
`example.com:8080/path` is accepted and given `https:`. Rejects non-http schemes and URLs with embedded
credentials.

### `isHttpUrl(value)`

True for an absolute http(s) URL.

### `VERSION`

The package version.

## Errors

All errors extend `OpenJobsError`, which has `code`, `message`, `details` and
a `toJSON()` that returns exactly those plus `name`.

| Class             | `code`                            | Extra properties           |
| ----------------- | --------------------------------- | -------------------------- |
| `InputError`      | `INVALID_INPUT`                   |                            |
| `ParseError`      | `PARSE_FAILED`                    | `source`, `index`          |
| `ValidationError` | `VALIDATION_FAILED`               | `details.issues`           |
| `FetchError`      | `FETCH_FAILED`                    | `url`, `status`            |
| `RateLimitError`  | `RATE_LIMITED`                    | `url`, `retryAfterSeconds` |
| `OpenJobsError`   | `UNSUPPORTED_SOURCE`, `IO_FAILED` |                            |

`isOpenJobsError(value)` is a type guard for `OpenJobsError` and its subclasses.
It also recognizes, by shape, an error created by the other module format's
copy of the package (ESM and CommonJS), which `instanceof` does not.

Branch on `code`, not on `message`. Messages may be reworded in a patch
release; codes change only in a major one.

## Exported types

Every shape described above is exported as a type:

- Listings: `JobListing`, `JobLocation`, `Salary`, `SalaryPeriod`,
  `EmploymentType`, `WorkplaceType`, `SourceName`, `ListingDraft`,
  `LocationInput`, `SalaryInput`.
- Pipeline and parsers: `BatchInput`, `BatchOptions`, `BatchResult`,
  `BatchStats`, `BatchError`, `ListingReport`, `ParseResult`,
  `ProcessingOptions`, `GenericOptions`, `GenericField`, `JsonLdExtraction`.
- Normalization and classification: `SalaryOptions`, `AnnualizeOptions`,
  `CurrencyOptions`, `WorkplaceSignals`, `WorkplaceOptions`,
  `EmploymentSignals`, `InternshipSignals`, `InternshipResult`,
  `ExpirationSignals`, `ExpirationOptions`, `ExpirationResult`.
- Duplicates and validation: `DedupeOptions`, `DedupeResult`,
  `DuplicateGroup`, `DuplicateReason`, `ValidateOptions`, `ValidationResult`,
  `ValidationIssue`, `IssueSeverity`, `CheckableField`.
- Export: `JsonExportOptions`, `CsvExportOptions`, `CsvColumn`.
- Fetching: `FetchableSource`, `FetchBoardOptions`, `FetchLike`,
  `FetchResponseLike`, `AbortSignalLike`.
- Utilities and errors: `CleanHtmlOptions`, `DateOptions`, `UrlOptions`,
  `ErrorCode`, `ErrorDetails`.
