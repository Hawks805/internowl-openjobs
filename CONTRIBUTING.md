# Contributing

Thanks for considering a contribution. Bug reports, payload samples, parsers
for new formats, documentation fixes and tests are all welcome.

## Getting set up

You need Node.js 22.18 or newer to work on the project. (The published
package itself runs on Node.js 18.3 and later; CI checks that separately.)

```sh
git clone https://github.com/Hawks805/internowl-openjobs.git
cd internowl-openjobs
npm install
npm test
```

Useful commands:

| Command                  | What it does                                          |
| ------------------------ | ----------------------------------------------------- |
| `npm test`               | Run the test suite once                               |
| `npm run test:watch`     | Re-run tests as files change                          |
| `npm run coverage`       | Run tests with coverage; fails below the thresholds   |
| `npm run lint`           | ESLint                                                |
| `npm run format`         | Format everything with Prettier                       |
| `npm run typecheck`      | TypeScript, no output                                 |
| `npm run build`          | Build `dist/` (ESM, CommonJS and type declarations)   |
| `npm run verify:package` | Pack, install into an empty project, and run it there |
| `npm run bench`          | Throughput benchmark (build first)                    |
| `npm run check`          | Everything CI runs                                    |

## Reporting a bug

The most useful bug report contains the smallest input that shows the problem,
what you got, and what you expected. For parsing problems, paste the single
record that goes wrong, with anything private replaced.

## Making a change

1. Open an issue first for anything larger than a small fix, so the approach
   can be agreed before you spend time on it.
2. Create a branch from `main`.
3. Add or change tests alongside the code. A bug fix should come with a test
   that fails without it.
4. Run `npm run check`.
5. Add a line to the "Unreleased" section of `CHANGELOG.md` if users would
   notice the change.
6. Open a pull request and describe what changed and why.

## Ground rules for the code

- **No runtime dependencies.** The published package depends on nothing.
  If a change seems to need a dependency, raise it in an issue first.
- **Parsers never throw on bad records.** A record that cannot be read becomes
  a `ParseError` in the result; the rest of the payload still parses. Only an
  unusable payload (not JSON, wrong type) throws, and it throws `InputError`.
- **Missing data is `null`, not a guess.** Classifiers return `unknown` when
  the evidence is thin. A wrong answer is worse than no answer.
- **Deterministic output.** Nothing may depend on the machine's time zone or
  locale. Anything that needs the current time takes it from `options.now`.
- **Fixtures are synthetic.** Do not commit real company payloads, real
  people's names, or anything copied from a job posting. Make up a company
  and use the `.test` top-level domain for URLs.
- **Public sources only.** Fetching code may only call endpoints the vendor
  documents for public use, one request at a time, and must surface rate
  limits to the caller rather than retrying around them.

## Adding a parser for a new format

1. Find the vendor's public documentation for the feed and link it in the
   parser's doc comment.
2. Add `src/parsers/<name>.ts`. Map each record to a `ListingDraft` and pass
   it through `collectListings`; `src/parsers/lever.ts` is a short example.
3. Add the name to `SourceName` in `src/types.ts`, to `SOURCE_NAMES` and the
   `switch` in `src/pipeline.ts`, and teach `detectSource` to recognize it.
4. Add a synthetic fixture under `tests/fixtures/` and tests in
   `tests/parsers.test.ts`.
5. Document it in `README.md` and `docs/API.md`.

## Releasing (maintainers)

1. Update the version in `package.json` and `src/version.ts` (a test checks
   they agree) and move the "Unreleased" entries in `CHANGELOG.md` under the
   new version.
2. Run `npm run check`.
3. Tag the commit `vX.Y.Z`, push the tag, and create a GitHub release with the
   tarball from `npm pack` attached.

Versions follow [Semantic Versioning](https://semver.org). Before 1.0, a
minor version may contain breaking changes; they are called out in the
changelog.

## Commit messages

Write a short imperative summary line ("Parse bi-weekly salary periods"),
then, if needed, a paragraph explaining why. There is no required prefix
format.

## Licence

By contributing you agree that your contribution is licensed under the
project's [MIT licence](LICENSE).
