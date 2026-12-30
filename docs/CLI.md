# Command-line reference

Installing the package adds an `openjobs` command (also available as
`internowl-openjobs`). From a project that has the package, run it with
`npx --no-install openjobs`; from a clone, with `node dist/cli.cjs`.

An unrelated package on the npm registry is also called `openjobs`. Plain
`npx openjobs` downloads and runs that one if this package is not installed
in the current project, so keep `--no-install`.

```
openjobs process [files...] [options]
openjobs validate [files...] [options]
openjobs fetch <source> <board> [options]
openjobs --help
openjobs --version
```

## Input

Each file may be:

- JSON in any supported format: a Greenhouse, Lever or Ashby response, a
  schema.org `JobPosting` document, or an array of job records;
- HTML containing schema.org `JobPosting` markup.

Give several files to process them as one batch; duplicates are found across
all of them. Use `-`, or give no file, to read standard input.

Input is read as UTF-8, or as UTF-16 when it starts with a byte-order mark.
Windows PowerShell 5.1 writes such files when output is redirected with `>`,
so the result of `openjobs fetch ... --raw > raw.json` can be read back.

The format of each file is detected automatically. Use `--source` when
detection gets it wrong; it then applies to every file in the run.

## Commands

### `process`

Runs the full pipeline and writes the normalized listings.

```sh
openjobs process board.json
openjobs process greenhouse.json lever.json --format csv --output jobs.csv
cat board.json | openjobs process --source lever --company "Northwind Labs"
```

Listings go to standard output, or to the file named by `--output`. Closing
the pipe early (`openjobs process big.json | head -1`) is not an error.

An input or record that could not be read is always reported on standard
error, one `error [file]: message` line each, so an empty result is not
mistaken for a feed with no jobs. With `--report`, a summary goes to standard
error as well, so it never mixes with the data:

```
inputs:             2
parsed:             148
failed:             0
skipped:            0
duplicates removed: 6
invalid:            1
expired:            4
output:             142
time:               21.4 ms
```

### `validate`

Runs the same pipeline but prints findings instead of listings: one line per
issue on standard output, and the summary and any read errors on standard
error.

```sh
openjobs validate board.json
```

```
error   generic:1a2b3c4d5e6f70  missing_title: Required field "title" is missing
warning generic:1a2b3c4d5e6f70  missing_locations: Recommended field "locations" is missing
```

It exits with status 1 when any record failed to parse or any listing has an
error-level issue, which makes it usable as a check in a build.

### `fetch`

Downloads one company's public job board from the vendor's documented
endpoint, then processes it like `process` does.

```sh
openjobs fetch greenhouse YOUR_BOARD --format csv
openjobs fetch lever YOUR_SITE --company "Your Company" --report
openjobs fetch ashby YOUR_BOARD --raw --pretty > raw.json
```

Sources: `greenhouse`, `lever`, `lever-eu`, `ashby`. With `--raw` the
downloaded payload is printed unprocessed.

`fetch` makes one request per run and does not retry. If the server answers
with a rate limit, the command reports it and exits with status 3. Wait
before trying again, and leave a pause between boards if you script several
runs.

## Options

| Option                 | Applies to        | Effect                                                                                      |
| ---------------------- | ----------------- | ------------------------------------------------------------------------------------------- |
| `-s, --source <name>`  | process, validate | `greenhouse`, `lever`, `ashby`, `schema-org`, `generic` or `auto` (default).                |
| `-c, --company <name>` | all               | Company name for feeds that do not include one.                                             |
| `-f, --format <name>`  | process, fetch    | `json` (default), `ndjson` or `csv`.                                                        |
| `-o, --output <file>`  | process, fetch    | Write to a file instead of standard output.                                                 |
| `--columns <list>`     | process, fetch    | Comma-separated CSV columns, in order. See the [column list](API.md#tocsvlistings-options). |
| `--pretty`             | process, fetch    | Indent JSON output.                                                                         |
| `--no-html`            | process, fetch    | Leave HTML descriptions out of the output.                                                  |
| `--no-dedupe`          | all               | Keep duplicate listings.                                                                    |
| `--drop-invalid`       | all               | Leave out listings with validation errors.                                                  |
| `--drop-expired`       | all               | Leave out expired listings.                                                                 |
| `--include-unlisted`   | all               | Keep Ashby postings that are not publicly listed.                                           |
| `--ttl-days <n>`       | all               | Treat listings as expired `n` days after posting.                                           |
| `--day-first`          | all               | Read `03/04/2026` as 3 April.                                                               |
| `--report`             | process, fetch    | Print the summary to standard error.                                                        |
| `--strict`             | process, fetch    | Exit 1 if any record failed to parse or any listing is invalid.                             |
| `--raw`                | fetch             | Print the downloaded payload without processing it.                                         |
| `-h, --help`           |                   | Show help.                                                                                  |
| `-v, --version`        |                   | Show the version.                                                                           |

## Exit codes

| Code | Meaning                                                                                   |
| ---- | ----------------------------------------------------------------------------------------- |
| 0    | Success.                                                                                  |
| 1    | Problems were found: `validate` found errors, or `--strict` was set and something failed. |
| 2    | Bad usage: unknown command, option, source, format or column; empty input.                |
| 3    | A file could not be read or written, or a network request failed.                         |

A payload that is not valid JSON, or text that is neither JSON nor HTML with
`application/ld+json` blocks, is a failed input, not a crash: it is counted
under `failed`, reported on standard error, the other files are still
processed, and the exit code is 0 unless `--strict` is set.

## Recipes

**Internships only**

```sh
openjobs process board.json --format ndjson \
  | node -e "require('readline').createInterface({input:process.stdin}).on('line',l=>{if(JSON.parse(l).isInternship)console.log(l)})"
```

**Fail a CI job when a feed degrades**

```sh
openjobs validate feed.json || { echo "feed has invalid listings"; exit 1; }
```

**Open the result in Excel**

Excel needs a byte order mark to detect UTF-8. The command line does not add
one; use the API (`toCsv(listings, { bom: true })`), or import the file
through Excel's "From Text/CSV" dialog and choose UTF-8.
