# Roadmap

This is a statement of direction, not a promise of dates. Items move up when
someone needs them; if one matters to you, say so in its issue or open one.

## Next (0.2)

- **More formats.** Workable, SmartRecruiters and Recruitee all publish
  documented public job feeds. Each is a self-contained parser plus fixture
  and tests, which makes them good first contributions.
- **Location data.** A larger country and alias table, and a longer list of
  cities that settle ambiguous two-letter codes.
- **Salary.** Ranges written with words ("sixty to seventy thousand"),
  bi-weekly and semi-monthly periods, and equity or bonus text kept as notes
  instead of being ignored.
- **schema.org output.** `toJobPostingJsonLd(listing)` to emit valid
  structured data from a normalized listing, the reverse of the parser.

## Later

- **Streaming.** An async-iterator pipeline for inputs too large to hold in
  memory, and NDJSON input on the command line.
- **Polite multi-board fetching.** A helper that fetches a list of boards
  sequentially with a configurable delay and honours `Retry-After`. It will
  stay conservative by default.
- **Seniority classification.** Entry, mid, senior, staff and management
  levels from titles.
- **Browser build.** The core has no Node-only dependencies apart from the
  CLI; a tested browser bundle would make that official.
- **Language coverage.** Deadline, workplace and employment phrases in
  languages other than English.

## Not planned

- Scraping sites that do not offer a public feed, or working around logins,
  rate limits or bot protection.
- A hosted service or a bundled database of companies.
- Ranking, recommendation or search.

## How to influence this

Open an issue describing the data you have and what you expected to get out.
Real payload samples (with anything private removed) are the most useful
thing a user can contribute.
