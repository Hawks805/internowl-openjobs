import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { InputError, OpenJobsError } from '../errors.js';
import type { CsvColumn } from '../export/csv.js';
import { toCsv } from '../export/csv.js';
import { toJson } from '../export/json.js';
import type { FetchableSource, FetchLike } from '../fetch.js';
import { fetchBoard } from '../fetch.js';
import type { BatchInput, BatchOptions, BatchResult } from '../pipeline.js';
import { processBatch, SOURCE_NAMES } from '../pipeline.js';
import type { SourceName } from '../types.js';
import { VERSION } from '../version.js';

/** Process exit codes. */
/**
 * Decodes file contents as UTF-8, or as UTF-16 when the file starts with a
 * byte-order mark. Windows PowerShell 5.1 writes UTF-16 when output is
 * redirected with `>`, so `openjobs fetch ... > jobs.json` produces one.
 */
export function decodeText(bytes: Uint8Array): string {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le');
  if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2, 2 + ((buffer.length - 2) & ~1)));
    return swapped.swap16().toString('utf16le');
  }
  return buffer.toString('utf8').replace(/^\ufeff/, '');
}

export const EXIT = { ok: 0, problems: 1, usage: 2, failure: 3 } as const;

/** Everything the CLI touches outside its arguments, so tests can substitute it. */
export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  readStdin: () => Promise<string>;
  fetch?: FetchLike;
  now?: Date;
}

const HELP = `openjobs ${VERSION}
Parse, normalize, validate and deduplicate job listings.

Usage
  openjobs process [files...] [options]   Run the full pipeline and print listings
  openjobs validate [files...] [options]  Report problems without printing listings
  openjobs fetch <source> <board>         Download a public job board, then process it
  openjobs --help | --version

Input
  Files may be JSON in any supported format, or HTML containing schema.org
  JobPosting markup. Use "-" or no file to read standard input.

Options
  -s, --source <name>     greenhouse, lever, ashby, schema-org, generic, auto (default auto)
  -c, --company <name>    Company name for feeds that do not include one
  -f, --format <name>     json, ndjson, csv (default json)
  -o, --output <file>     Write to a file instead of standard output
      --columns <list>    Comma-separated CSV columns
      --pretty            Indent JSON output
      --no-html           Omit HTML descriptions from the output
      --no-dedupe         Keep duplicate listings
      --drop-invalid      Leave out listings with validation errors
      --drop-expired      Leave out expired listings
      --include-unlisted  Keep Ashby postings that are not publicly listed
      --ttl-days <n>      Treat listings as expired n days after posting
      --day-first         Read 03/04/2026 as 3 April
      --report            Print a summary to standard error
      --strict            Exit 1 if anything failed to parse or validate
      --raw               With fetch: print the downloaded payload unprocessed

Fetch sources
  greenhouse, lever, lever-eu, ashby. One request per run, no retries.

Exit codes
  0 success   1 problems found (--strict, validate)   2 bad usage   3 I/O or network failure
`;

const OPTIONS = {
  source: { type: 'string', short: 's' },
  company: { type: 'string', short: 'c' },
  format: { type: 'string', short: 'f' },
  output: { type: 'string', short: 'o' },
  columns: { type: 'string' },
  pretty: { type: 'boolean' },
  'no-html': { type: 'boolean' },
  'no-dedupe': { type: 'boolean' },
  'drop-invalid': { type: 'boolean' },
  'drop-expired': { type: 'boolean' },
  'include-unlisted': { type: 'boolean' },
  'ttl-days': { type: 'string' },
  'day-first': { type: 'boolean' },
  report: { type: 'boolean' },
  strict: { type: 'boolean' },
  raw: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const;

type Flags = ReturnType<typeof parseFlags>['values'];

function parseFlags(argv: string[]) {
  return parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
}

class UsageError extends Error {}

function sourceFlag(value: string | undefined): SourceName | 'auto' {
  if (value === undefined || value === 'auto') return 'auto';
  if ((SOURCE_NAMES as readonly string[]).includes(value)) return value as SourceName;
  throw new UsageError(`Unknown source "${value}". Use one of: ${SOURCE_NAMES.join(', ')}, auto`);
}

function batchOptions(flags: Flags, io: CliIo): BatchOptions {
  const options: BatchOptions = {
    company: flags.company,
    now: io.now,
    dedupe: !flags['no-dedupe'],
    dropInvalid: flags['drop-invalid'],
    dropExpired: flags['drop-expired'],
    includeUnlisted: flags['include-unlisted'],
    dayFirst: flags['day-first'],
    keepDescriptionHtml: !flags['no-html'],
  };
  if (flags['ttl-days'] !== undefined) {
    const days = Number(flags['ttl-days']);
    if (!Number.isFinite(days) || days <= 0)
      throw new UsageError('--ttl-days must be a positive number');
    options.defaultTtlDays = days;
  }
  return options;
}

async function readInputs(
  files: string[],
  source: SourceName | 'auto',
  io: CliIo,
): Promise<BatchInput[]> {
  const targets = files.length === 0 ? ['-'] : files;
  const inputs: BatchInput[] = [];
  for (const target of targets) {
    let payload: string;
    try {
      payload = target === '-' ? await io.readStdin() : decodeText(await readFile(target));
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new OpenJobsError(
        'IO_FAILED',
        `Cannot read ${target}: ${reason}`,
        { file: target },
        cause,
      );
    }
    if (payload.trim() === '')
      throw new InputError(`${target === '-' ? 'Standard input' : target} is empty`);
    inputs.push({ payload, source, label: target === '-' ? 'stdin' : target });
  }
  return inputs;
}

function render(result: BatchResult, flags: Flags): string {
  const format = flags.format ?? 'json';
  if (format === 'csv') {
    const columns = flags.columns
      ?.split(',')
      .map((column) => column.trim())
      .filter(Boolean) as CsvColumn[] | undefined;
    return toCsv(result.listings, { columns });
  }
  if (format === 'ndjson') return toJson(result.listings, { ndjson: true });
  if (format === 'json') return toJson(result.listings, { pretty: flags.pretty }) + '\n';
  throw new UsageError(`Unknown format "${format}". Use json, ndjson or csv`);
}

function summary(result: BatchResult): string {
  const { stats } = result;
  const lines = [
    `inputs:             ${stats.inputs}`,
    `parsed:             ${stats.parsed}`,
    `failed:             ${stats.failed}`,
    `skipped:            ${stats.skipped}`,
    `duplicates removed: ${stats.duplicatesRemoved}`,
    `invalid:            ${stats.invalid}`,
    `expired:            ${stats.expired}`,
    `output:             ${stats.output}`,
    `time:               ${stats.durationMs} ms`,
  ];
  return lines.join('\n') + '\n' + errorLines(result);
}

/** One line per input or record that could not be read. */
function errorLines(result: BatchResult): string {
  return result.errors
    .map(({ label, error }) => `error${label ? ` [${label}]` : ''}: ${error.message}\n`)
    .join('');
}

async function emit(text: string, flags: Flags, io: CliIo): Promise<void> {
  if (flags.output) {
    try {
      await writeFile(flags.output, text, 'utf8');
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new OpenJobsError(
        'IO_FAILED',
        `Cannot write ${flags.output}: ${reason}`,
        { file: flags.output },
        cause,
      );
    }
  } else {
    io.stdout(text);
  }
}

function hasProblems(result: BatchResult): boolean {
  return result.stats.failed > 0 || result.stats.invalid > 0;
}

async function runProcess(result: BatchResult, flags: Flags, io: CliIo): Promise<number> {
  await emit(render(result, flags), flags, io);
  // Failures are always reported, so that an empty result is never mistaken
  // for "there were no jobs".
  if (flags.report) io.stderr(summary(result));
  else if (result.errors.length > 0) io.stderr(errorLines(result));
  return flags.strict && hasProblems(result) ? EXIT.problems : EXIT.ok;
}

function runValidate(result: BatchResult, io: CliIo): number {
  const lines: string[] = [];
  for (const report of result.reports) {
    for (const issue of report.issues) {
      lines.push(`${issue.severity.padEnd(7)} ${report.id}  ${issue.code}: ${issue.message}`);
    }
  }
  if (lines.length > 0) io.stdout(lines.join('\n') + '\n');
  io.stderr(summary(result));
  return hasProblems(result) ? EXIT.problems : EXIT.ok;
}

/**
 * Runs the command-line interface and returns the exit code. It never calls
 * `process.exit` and never throws; the caller decides what to do with the code.
 */
export async function runCli(argv: string[], io: CliIo): Promise<number> {
  try {
    let parsed: ReturnType<typeof parseFlags>;
    try {
      parsed = parseFlags(argv);
    } catch (cause) {
      throw new UsageError(cause instanceof Error ? cause.message : String(cause));
    }
    const { values: flags, positionals } = parsed;

    if (flags.version) {
      io.stdout(`${VERSION}\n`);
      return EXIT.ok;
    }
    const [command, ...rest] = positionals;
    if (flags.help || command === undefined || command === 'help') {
      io.stdout(HELP);
      return flags.help || command === 'help' ? EXIT.ok : EXIT.usage;
    }

    if (command === 'process' || command === 'validate') {
      const inputs = await readInputs(rest, sourceFlag(flags.source), io);
      const result = processBatch(inputs, batchOptions(flags, io));
      return command === 'process' ? await runProcess(result, flags, io) : runValidate(result, io);
    }

    if (command === 'fetch') {
      const [source, board] = rest;
      if (!source || !board || rest.length > 2)
        throw new UsageError('Usage: openjobs fetch <source> <board>');
      const payload = await fetchBoard(source as FetchableSource, board, { fetch: io.fetch });
      if (flags.raw) {
        await emit(JSON.stringify(payload, null, flags.pretty ? 2 : undefined) + '\n', flags, io);
        return EXIT.ok;
      }
      const parser: SourceName = source === 'lever-eu' ? 'lever' : (source as SourceName);
      const result = processBatch(
        [{ payload, source: parser, label: `${source}:${board}` }],
        batchOptions(flags, io),
      );
      return await runProcess(result, flags, io);
    }

    throw new UsageError(`Unknown command "${command}". Run "openjobs --help" for usage`);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`openjobs: ${error.message}\n`);
      return EXIT.usage;
    }
    if (error instanceof InputError) {
      io.stderr(`openjobs: ${error.message}\n`);
      return EXIT.usage;
    }
    const message = error instanceof Error ? error.message : String(error);
    io.stderr(`openjobs: ${message}\n`);
    return EXIT.failure;
  }
}
