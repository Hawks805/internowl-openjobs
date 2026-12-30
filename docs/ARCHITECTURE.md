# Architecture

OpenJobs is a small pipeline. Data moves in one direction and each stage has
one job.

```mermaid
flowchart TD
  A[Payload: JSON, JSON string or HTML] --> B{detectSource}
  B --> C[Source parser]
  C -->|one ListingDraft per record| D[normalizeListing]
  C -.->|unreadable record| X[ParseError, collected]
  D --> E[JobListing]
  E --> F[dedupeListings]
  F --> G[validateListing]
  G --> H[BatchResult: listings, duplicates, reports, errors, stats]
  H --> I[toJson / toCsv]
```

## Layout

```
src/
  index.ts            public exports, nothing else
  types.ts            JobListing, ListingDraft and friends
  options.ts          ProcessingOptions
  errors.ts           OpenJobsError and its subclasses
  pipeline.ts         detectSource, parseListings, processBatch
  parsers/            one file per source, plus shared helpers
  normalize/          listing.ts (the hub), salary, currency, location
  classify/           workplace, employment, internship, expiration
  fingerprint.ts      company and title normalization, listing fingerprint
  dedupe.ts           duplicate detection
  validate.ts         validation and missing-field detection
  export/             json.ts, csv.ts
  fetch.ts            public board endpoints
  utils/              html, dates, url, text
  cli/run.ts          the command-line interface, with injected I/O
  cli.ts              process entry point for the binary
```

Dependencies point inward: `utils` depends on nothing, `normalize` and
`classify` depend on `utils`, parsers depend on `normalize`, and `pipeline`
ties them together. Nothing imports from `cli`.

## Two shapes: draft and listing

A parser does not produce a `JobListing` directly. It fills in a
`ListingDraft`, whose fields are all optional and typed `unknown`:

```ts
{
  source: 'lever',
  sourceId: posting.id,
  title: posting.text,
  locations: ['New York, NY'],
  workplaceHint: posting.workplaceType,   // whatever the source said
  employmentHint: categories.commitment,  // free text is fine
  salary: { min, max, currency, period }, // or a string
  descriptionHtml: '...',
  postedAt: 1793620800000,                // any date form
}
```

`normalizeListing` turns that into a `JobListing`. This split is the main
design decision in the library:

- **A parser is only a field mapping.** It knows where a source keeps its
  title and its pay, and nothing about how to clean HTML or read a date. The
  Lever parser is about a hundred lines.
- **Every source gets identical treatment.** A salary from Ashby and a salary
  scraped out of a Greenhouse description go through the same code and come
  out in the same units.
- **Adding a source is cheap.** Map the fields, call `collectListings`, add a
  fixture.

## Normalization

`normalizeListing` runs these steps, in this order, because later ones use
the output of earlier ones:

1. **Inline text.** Title, company, department and team are cut at 1,000
   characters, have tags removed and entities decoded, and whitespace
   collapsed.
2. **Description.** Input is cut at 2,000,000 characters. Entity-escaped HTML
   is unescaped; plain text is produced by `cleanHtml`. A "description" with
   no markup is kept as text only.
3. **Locations.** Strings are split into places and parsed; structured
   addresses are normalized; repeats are dropped; a country hint replaces a
   state guess that used the same two-letter code, and fills in the primary
   location if it lacks a country.
4. **Workplace type.** From the source's value, its remote flag, the title
   and raw location text, then the description.
5. **Internship and employment type.** From the source's value and the title;
   the description only adjusts confidence.
6. **Dates.** Posted and updated dates become ISO 8601 UTC.
7. **Expiry.** From the source, then a deadline in the description, then an
   optional time-to-live.
8. **Salary.** From structured data, then salary text, then the description.
9. **URLs.** Canonicalized.
10. **Fingerprint and id.** The id is `source:sourceId`, or
    `source:fingerprint` when the source has no id, so ids are unique only
    when the source supplies them.

Normalization never throws on missing or odd data. An empty draft produces a
listing with an empty title and nulls. Deciding whether that is acceptable is
the validator's job, not the normalizer's.

## Classification philosophy

Classifiers are ordered lists of rules, not statistical models, for three
reasons: their behaviour can be read and tested, they need no data or
dependencies, and a wrong classification can be traced to a rule and fixed.

Two principles run through all of them:

- **Prefer the source.** A workplace or employment value supplied by the
  system of record beats anything inferred from text.
- **Unknown beats wrong.** The description is the least reliable signal.
  Workplace classification only accepts explicit statements from it;
  internship classification never lets it decide. If a rule would be right
  most of the time and badly wrong the rest, it is left out.

`classifyInternship` returns the rules that fired, so a surprising result can
be explained without stepping through the code.

## Duplicate detection

Listings are linked pairwise and the links are merged with a disjoint-set
structure, so if A matches B and B matches C, all three form one group.

1. **Exact keys.** `source` + `sourceId` + company, and the canonical URL,
   are looked up in a map. A shared key is not enough on its own: the same id
   links two listings only if the title or the URL also matches, and the same
   URL only if the title or the id also matches.
2. **Content keys.** Listings with a company are put in buckets keyed by
   normalized company, title and first location. The title key drops filler
   words, bracketed or trailing workplace labels and plural endings, so
   near-identical titles land in the same bucket; any other difference,
   including word order, gives a different key. With `fuzzy: false` the key is
   the normalized title as it stands.

Step 2 rests on circumstantial evidence, so it is checked against the
descriptions: if both listings have one and the two are clearly different
(similarity below `descriptionThreshold`, 0.75 by default), the listings are
kept apart. That is what stops two real openings for "Software Engineer" in
the same office from being merged. Two listings that the same source numbers
differently are merged only when both have descriptions that agree.

Both steps are one pass. Each listing is compared with at most 16 earlier
listings that share its key, so the work grows in step with the input; see
the README for measured throughput.

## Errors

There are two kinds of failure and they are handled differently.

- **A bad record** (not an object, or a mapper that throws) becomes a
  `ParseError` in the result's `errors`, carrying the record's index. The
  rest of the payload is parsed. This is the common case with real feeds and
  must not cost you the batch.
- **A bad payload** (not JSON, a number where an object was expected) throws
  `InputError`, because there is nothing to salvage. `processBatch` catches
  it, records it against that input, and carries on with the others. Text
  that is neither JSON nor a page with `application/ld+json` scripts is
  reported as a `ParseError` rather than as zero listings.

`failFast` turns both into exceptions for callers who prefer that.

## Safety when parsing untrusted input

Job feeds are untrusted input, and the code is written with that in mind:

- No `eval`, no dynamic `require`, no prototype-walking assignment. Records
  are read by key and never merged into other objects.
- HTML is never rendered or executed. `cleanHtml` removes script and style
  blocks with their contents, and an unclosed `<script>` swallows the rest of
  the input rather than leaking it into the text. Its output is plain text,
  not safe HTML: escaped source text such as `&lt;b&gt;` is decoded to the
  characters `<b>`, so callers must HTML-escape it on output.
- Running time grows in step with input size, whatever the input contains:
  - Regular expressions are written without nested unbounded quantifiers,
    and where a pattern allows a gap inside long text the gap is bounded
    (`{0,30}` rather than `*`).
  - Input is cut before matching: one-line fields at 1,000 characters,
    salary text at 400, location text at 300, date strings over 100 are
    rejected, and descriptions are cut at 2,000,000.
  - HTML is stripped by a single left-to-right scanner, not by regular
    expressions. It visits each character a bounded number of times and
    repeats at most four times to remove tags that the previous pass
    uncovered.
  - Duplicate detection compares each listing with at most 16 others that
    share its key.
  - `tests/hardening.test.ts` times each of these on inputs built to provoke
    slow matching, at one size and at four times that size, and fails if the
    larger run takes more than ten times as long (with a 250 ms floor for
    noisy machines).
- CSV export neutralizes cells that a spreadsheet would run as formulas, and
  looks up columns by own property only.
- `buildBoardUrl` only produces URLs on the four vendor hosts, and validates
  the board name against a strict pattern before it is put in a path.
  `fetchBoard` does not follow redirects and refuses responses over
  `maxResponseSize`.

## The command line

`src/cli/run.ts` exports `runCli(argv, io)`. It takes its output functions,
its standard-input reader, its `fetch` and its clock as arguments, returns an
exit code, and never calls `process.exit`. That is what lets the test suite
drive the whole CLI in-process. `src/cli.ts` is the thin wrapper that
connects it to the real process. Files and standard input are decoded as
UTF-8, or as UTF-16 when they start with a byte-order mark, and a closed
output pipe (`| head -1`) ends the process quietly.

## Build and packaging

`tsup` builds two entry points: the library as ESM and CommonJS with type
declarations, and the CLI as CommonJS only (`dist/cli.cjs`). The package has no runtime dependencies,
so the published tarball is `dist/` plus the README, changelog and licence.
`npm run verify:package` packs it, installs it into an empty project, and
checks ESM import, CommonJS require, type-checking under `NodeNext` with no
DOM library and no `@types/node`, and the binary.
