import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { decodeText, EXIT, runCli } from '../src/cli/run.js';
import { VERSION } from '../src/index.js';
import { fixture, NOW } from './helpers.js';

const fixturePath = (name: string): string =>
  fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const workdir = mkdtempSync(join(tmpdir(), 'openjobs-cli-'));
afterAll(() => rmSync(workdir, { recursive: true, force: true }));

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(args: string[], stdin = '', fetchMock?: typeof fetch): Promise<Run> {
  let stdout = '';
  let stderr = '';
  const code = await runCli(args, {
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
    readStdin: async () => stdin,
    fetch: fetchMock,
    now: NOW,
  });
  return { code, stdout, stderr };
}

describe('openjobs CLI', () => {
  it('prints help and the version', async () => {
    const help = await run(['--help']);
    expect(help.code).toBe(EXIT.ok);
    expect(help.stdout).toContain('openjobs process [files...]');
    expect((await run(['help'])).code).toBe(EXIT.ok);
    expect(await run(['--version'])).toEqual({ code: EXIT.ok, stdout: `${VERSION}\n`, stderr: '' });
    expect(await run(['-v'])).toMatchObject({ stdout: `${VERSION}\n` });
  });

  it('shows usage and exits 2 when called with no command', async () => {
    const result = await run([]);
    expect(result.code).toBe(EXIT.usage);
    expect(result.stdout).toContain('Usage');
  });

  it('processes a file to JSON', async () => {
    const result = await run(['process', fixturePath('greenhouse.json')]);
    expect(result.code).toBe(EXIT.ok);
    expect(result.stderr).toBe('');
    const listings = JSON.parse(result.stdout);
    expect(listings).toHaveLength(3);
    expect(listings[0]).toMatchObject({ id: 'greenhouse:7000001', isInternship: true });
  });

  it('reads standard input when no file or "-" is given', async () => {
    const piped = await run(['process'], fixture('lever.json'));
    expect(JSON.parse(piped.stdout)).toHaveLength(3);
    const dashed = await run(
      ['process', '-', '--source', 'lever', '--company', 'Northwind Labs GmbH'],
      fixture('lever.json'),
    );
    expect(JSON.parse(dashed.stdout)[0].company).toBe('Northwind Labs GmbH');
  });

  it('processes several files of different formats at once', async () => {
    const result = await run([
      'process',
      fixturePath('greenhouse.json'),
      fixturePath('lever.json'),
      fixturePath('ashby.json'),
      fixturePath('schema-org.html'),
      fixturePath('generic.json'),
      '--report',
    ]);
    expect(result.code).toBe(EXIT.ok);
    expect(JSON.parse(result.stdout)).toHaveLength(11);
    expect(result.stderr).toMatch(/inputs:\s+5/);
    expect(result.stderr).toMatch(/parsed:\s+11/);
    expect(result.stderr).toMatch(/skipped:\s+1/);
    expect(result.stderr).toContain('schema-org.html]: JSON-LD block 2 is not valid JSON');
  });

  it('writes CSV, NDJSON and pretty JSON', async () => {
    const csv = await run([
      'process',
      fixturePath('lever.json'),
      '--format',
      'csv',
      '--columns',
      'title, company,salary_min',
    ]);
    expect(csv.stdout).toBe(
      'title,company,salary_min\r\nData Analyst Intern,Northwind Labs,28\r\nStaff Backend Engineer,Northwind Labs,95000\r\nOffice Coordinator (Part-Time),Northwind Labs,24\r\n',
    );
    const ndjson = await run(['process', fixturePath('lever.json'), '-f', 'ndjson', '--no-html']);
    const lines = ndjson.stdout.trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[0]!).descriptionHtml).toBeNull();
    const pretty = await run(['process', fixturePath('lever.json'), '--pretty']);
    expect(pretty.stdout).toContain('\n  {\n    "id"');
  });

  it('writes to a file with --output', async () => {
    const target = join(workdir, 'out.csv');
    const result = await run(['process', fixturePath('ashby.json'), '-f', 'csv', '-o', target]);
    expect(result).toEqual({ code: EXIT.ok, stdout: '', stderr: '' });
    expect(readFileSync(target, 'utf8').split('\r\n')).toHaveLength(4);
  });

  it('applies filtering flags', async () => {
    const twice = [fixturePath('lever.json'), fixturePath('lever.json')];
    expect(JSON.parse((await run(['process', ...twice])).stdout)).toHaveLength(3);
    expect(JSON.parse((await run(['process', ...twice, '--no-dedupe'])).stdout)).toHaveLength(6);
    expect(
      JSON.parse((await run(['process', fixturePath('ashby.json'), '--include-unlisted'])).stdout),
    ).toHaveLength(3);

    const stale = JSON.stringify([
      { title: 'Old', company: 'A', url: 'https://a.test/1', date_posted: '03/04/2026' },
      { title: '', company: 'A', url: 'https://a.test/2' },
    ]);
    expect(JSON.parse((await run(['process', '--drop-invalid'], stale)).stdout)).toHaveLength(1);
    expect(
      JSON.parse((await run(['process', '--ttl-days', '30', '--drop-expired'], stale)).stdout),
    ).toHaveLength(1);
    const dayFirst = JSON.parse((await run(['process', '--day-first'], stale)).stdout);
    expect(dayFirst[0].postedAt).toBe('2026-04-03T00:00:00.000Z');
  });

  it('exits 1 in strict mode when something failed', async () => {
    expect((await run(['process', fixturePath('schema-org.html')])).code).toBe(EXIT.ok);
    expect((await run(['process', fixturePath('schema-org.html'), '--strict'])).code).toBe(
      EXIT.problems,
    );
    expect((await run(['process', fixturePath('lever.json'), '--strict'])).code).toBe(EXIT.ok);
  });

  it('validates and reports issues', async () => {
    const clean = await run(['validate', fixturePath('greenhouse.json')]);
    expect(clean.code).toBe(EXIT.ok);
    expect(clean.stdout).toBe('');
    expect(clean.stderr).toMatch(/invalid:\s+0/);

    const dirty = await run(['validate'], JSON.stringify([{ title: '', company: 'A' }]));
    expect(dirty.code).toBe(EXIT.problems);
    expect(dirty.stdout).toContain('error   ');
    expect(dirty.stdout).toContain('missing_title: Required field "title" is missing');
    expect(dirty.stdout).toContain('warning ');
    expect(dirty.stderr).toMatch(/invalid:\s+1/);
  });

  it('fetches a board through the injected fetch and processes it', async () => {
    const fetchMock = vi.fn(
      async () => new Response(fixture('lever.json')),
    ) as unknown as typeof fetch;
    const result = await run(['fetch', 'lever-eu', 'northwind-labs'], '', fetchMock);
    expect(result.code).toBe(EXIT.ok);
    expect(JSON.parse(result.stdout)).toHaveLength(3);
    expect((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe(
      'https://api.eu.lever.co/v0/postings/northwind-labs?mode=json',
    );

    const raw = await run(['fetch', 'lever', 'northwind-labs', '--raw', '--pretty'], '', fetchMock);
    expect(JSON.parse(raw.stdout)[0].text).toBe('Data Analyst Intern');
    expect(raw.stdout).toContain('\n  {');
  });

  it('reports fetch failures with exit code 3', async () => {
    const missing = vi.fn(
      async () => new Response('Not Found', { status: 404 }),
    ) as unknown as typeof fetch;
    const result = await run(['fetch', 'greenhouse', 'nope'], '', missing);
    expect(result).toEqual({
      code: EXIT.failure,
      stdout: '',
      stderr: 'openjobs: No greenhouse job board named "nope"\n',
    });
    const limited = vi.fn(async () => new Response('', { status: 429 })) as unknown as typeof fetch;
    expect((await run(['fetch', 'ashby', 'acme'], '', limited)).code).toBe(EXIT.failure);
  });

  it.each([
    [['process', '--format', 'xml'], 'Unknown format "xml"'],
    [['process', '--source', 'workday'], 'Unknown source "workday"'],
    [['process', '--ttl-days', 'soon'], '--ttl-days must be a positive number'],
    [['process', '--nope'], "Unknown option '--nope'"],
    [['frobnicate'], 'Unknown command "frobnicate"'],
    [['fetch', 'greenhouse'], 'Usage: openjobs fetch <source> <board>'],
    [['fetch', 'workday', 'acme'], 'Cannot fetch from source "workday"'],
    [['fetch', 'greenhouse', '../x'], 'Board name may only contain'],
    [['process', '--format', 'csv', '--columns', 'bogus'], 'Unknown CSV column "bogus"'],
  ])('rejects %j as a usage error', async (args, message) => {
    const result = await run(args as string[], '[]');
    expect(result.code).toBe(EXIT.usage);
    expect(result.stderr).toContain(message as string);
    expect(result.stdout).toBe('');
  });

  it('reports empty and unreadable input', async () => {
    expect(await run(['process'], '   ')).toEqual({
      code: EXIT.usage,
      stdout: '',
      stderr: 'openjobs: Standard input is empty\n',
    });
    const missing = await run(['process', join(workdir, 'does-not-exist.json')]);
    expect(missing.code).toBe(EXIT.failure);
    expect(missing.stderr).toContain('Cannot read');
    const unwritable = await run([
      'process',
      fixturePath('lever.json'),
      '-o',
      join(workdir, 'no', 'such', 'dir', 'out.json'),
    ]);
    expect(unwritable.code).toBe(EXIT.failure);
    expect(unwritable.stderr).toContain('Cannot write');
  });

  it('treats malformed JSON as a collected failure, not a crash', async () => {
    const result = await run(['process', '--report', '--strict'], '{"jobs": [');
    expect(result.code).toBe(EXIT.problems);
    expect(result.stdout).toBe('[]\n');
    expect(result.stderr).toMatch(/failed:\s+1/);
  });

  it('fails on input that is neither JSON nor a page with structured data', async () => {
    const path = join(workdir, 'garbage.txt');
    writeFileSync(path, 'this is not a job feed\n');
    const strict = await run(['process', path, '--strict']);
    expect(strict.code).toBe(EXIT.problems);
    expect(strict.stderr).toMatch(/neither JSON nor HTML/);
    const validated = await run(['validate', path]);
    expect(validated.code).toBe(EXIT.problems);
    expect(validated.stdout + validated.stderr).toMatch(/failed:\s+1/);
  });

  it('reads UTF-16 files, which Windows PowerShell writes on redirect', async () => {
    const json = fixture('generic.json');
    const little = join(workdir, 'utf16le.json');
    writeFileSync(little, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json, 'utf16le')]));
    const big = join(workdir, 'utf16be.json');
    writeFileSync(
      big,
      Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(json, 'utf16le').swap16()]),
    );
    const expected = await run(['process', fixturePath('generic.json')]);
    expect((await run(['process', little])).stdout).toBe(expected.stdout);
    expect((await run(['process', big])).stdout).toBe(expected.stdout);
    expect(decodeText(Buffer.from('\ufeff[1]', 'utf8'))).toBe('[1]');
  });

  it('rejects CSV column names inherited from Object.prototype as usage errors', async () => {
    for (const column of ['constructor', '__proto__']) {
      const result = await run([
        'process',
        fixturePath('generic.json'),
        '--format',
        'csv',
        '--columns',
        column,
      ]);
      expect(result.code).toBe(EXIT.usage);
    }
  });
});
