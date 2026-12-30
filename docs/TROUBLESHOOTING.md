# Troubleshooting

## `company` is null, or looks like a URL slug

Lever and Ashby feeds do not include the company's name. The parsers fall
back to the board slug in the job URL, so `northwind-labs` becomes
`Northwind Labs`. Pass the real name:

```ts
parseLever(payload, { company: 'Northwind Labs GmbH' });
processBatch([{ payload, company: 'Northwind Labs GmbH' }]);
```

```sh
openjobs process board.json --company "Northwind Labs GmbH"
```

Greenhouse includes `company_name` and needs nothing.

## Greenhouse listings have no description or salary

The board endpoint returns titles and locations only unless you ask for more.
Add `content=true` for descriptions and `pay_transparency=true` for pay
ranges:

```
https://boards-api.greenhouse.io/v1/boards/YOUR_BOARD/jobs?content=true&pay_transparency=true
```

`fetchBoard('greenhouse', ...)` adds both. Many companies do not publish pay
ranges at all; an empty `pay_input_ranges` is normal.

## Ashby listings have no salary

Add `includeCompensation=true` to the request. `fetchBoard('ashby', ...)`
does.

## Some Ashby jobs are missing

Postings with `isListed: false` are reachable only by direct link and are
skipped by default. They are counted in `skipped`. Set
`includeUnlisted: true` (or `--include-unlisted`) to keep them.

## `Leipzig, DE` came out as Delaware

A two-letter code after a city is read as a US state or Canadian province
first, because that is what it means in most job data. A short built-in list
of large cities is the exception, so `Berlin, DE`, `Tel Aviv, IL`,
`Toronto, CA` and `Bangalore, IN` get the right country. For any other city,
write the country name (`Leipzig, Germany`), use three parts
(`Leipzig, Saxony, DE`), or supply the country separately: Lever's `country`
field and the `countryHint` of a `ListingDraft` both replace a state guess
that used the same code.

## A date came out a month off

`03/04/2026` is read as March 4 by default. For day-first data set
`dayFirst: true` or `--day-first`. Dates whose first number is above 12 are
always read day-first, and `D.M.YYYY` with dots is always day-first.

## A date came out as null

Dates with no time zone and a time written in prose ("March 4, 2026 10:30
AM") are rejected on purpose: guessing the zone would give different answers
on different machines. Convert them before passing them in. So are years
before 1990 or after 2100, dates that do not exist, offsets beyond ±14:00,
and strings longer than 100 characters.

## `salary.period` is null

The text named no period and the amount was between 500 and 10,000, where
hourly, monthly and yearly are all plausible. Nothing is guessed there.
Supply the period in the source data. A structured period of `biweekly` or
`semi-monthly` has no equivalent and is also `null`.

## `salary.currency` is null

No symbol or code was found. A bare `$` is taken as USD by default; change
that with `defaultDollarCurrency`.

## A salary was found in the description that is not the salary

`findSalaryInText` is conservative, but descriptions are unpredictable. Turn
it off with `extractSalaryFromDescription: false`, and please open an issue
with the sentence that fooled it.

## `workplaceType` is `unknown` for listings with an office address

A location alone does not say whether a role is onsite or hybrid, so nothing
is assumed. If your data means onsite when it gives an address, set
`assumeOnsiteWhenLocated: true`.

## Two different jobs were merged, or two copies were not

Look at `reasons` on the group to see what linked them:

```ts
const { groups } = dedupeListings(listings);
console.log(groups.map((group) => [group.kept.title, group.reasons]));
```

- To stop near-identical titles from matching, set `fuzzy: false`.
- To require closer descriptions before merging, raise
  `descriptionThreshold`; to ignore descriptions, set it to `0`.
- A shared `sourceId` or URL links two listings only when a second field
  agrees: the same id needs the same company and the same title or URL, and
  the same URL needs the same title or id.
- Two listings from one source with different ids and the same company,
  title and location are merged only when both have descriptions that agree.
- Listings with no company are linked only by id or URL.
- Copies with different titles and URLs are not linked. Post-process on
  `fingerprint` or on your own key.

## `Input is neither JSON nor HTML with application/ld+json blocks`

The text does not start with `[` or `{` and contains no JSON-LD script. It is
reported as a `ParseError` and counted under `failed`. If the message mentions
NUL characters, the text is probably UTF-16; decode it before passing it in.
The command line decodes UTF-16 files that start with a byte-order mark.

## The CSV shows garbled characters in Excel

Excel assumes a legacy encoding unless the file starts with a byte order
mark. Use `toCsv(listings, { bom: true })`.

## Cells start with an apostrophe in the CSV

That is formula protection. A title such as `=HYPERLINK(...)` would
otherwise run as a formula when the file is opened. Cells whose first
character after any leading spaces is `=`, `+`, `-` or `@` get the prefix. If you are loading the
CSV into a database rather than a spreadsheet, turn it off with
`sanitizeFormulas: false`.

## `openjobs: command not found`

The command exists only where the package is installed. Inside a project
that has it, use `npx --no-install openjobs`. From a clone of this
repository, run `npm run build` and then `node dist/cli.cjs`.

Keep the `--no-install` flag. An unrelated package on the npm registry is
also called `openjobs`, and plain `npx openjobs` downloads and runs that one
when this package is not installed in the current project.

## `RateLimitError` from `fetchBoard`

The vendor asked you to slow down. `retryAfterSeconds` holds how long it
asked for, when it said. The library will not retry for you. Wait, and space
your requests further apart.

## `ERR_REQUIRE_ESM` or missing types

The package provides both module formats and declares them in `exports`. If
your TypeScript project cannot find the types, set `moduleResolution` to
`NodeNext`, `Node16` or `Bundler`. The package needs Node.js 18.3 or newer.

## Something else

Open an issue with the smallest input that shows the problem, what you got
and what you expected. Replace anything private first.
