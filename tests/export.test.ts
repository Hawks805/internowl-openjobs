import { describe, expect, it } from 'vitest';
import { DEFAULT_CSV_COLUMNS, InputError, toCsv, toJson } from '../src/index.js';
import { listing } from './helpers.js';

const sample = listing({
  sourceId: '42',
  title: 'Engineer, "Platform"',
  company: 'Acme, Inc.',
  locations: ['Austin, TX', 'London, UK'],
  salary: '$100,000 - $120,000 per year',
  descriptionHtml: '<p>Line one</p><p>Line two</p>',
  postedAt: '2026-12-01',
});

/** A small RFC 4180 reader, to check that what we write can be read back. */
function readCsv(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else cell += char;
  }
  return rows;
}

describe('toJson', () => {
  it('writes a JSON array that round-trips', () => {
    expect(JSON.parse(toJson([sample]))).toEqual([sample]);
    expect(toJson([])).toBe('[]');
  });

  it('indents when asked', () => {
    expect(toJson([sample], { pretty: true })).toContain('\n  {\n    "id"');
    expect(toJson([sample])).not.toContain('\n');
  });

  it('writes newline-delimited JSON', () => {
    const text = toJson([sample, sample], { ndjson: true });
    const lines = text.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe('');
    expect(JSON.parse(lines[0]!)).toEqual(sample);
    expect(toJson([], { ndjson: true })).toBe('');
  });

  it('can omit HTML', () => {
    expect(sample.descriptionHtml).not.toBeNull();
    expect(JSON.parse(toJson([sample], { omitHtml: true }))[0].descriptionHtml).toBeNull();
    expect(sample.descriptionHtml).not.toBeNull();
  });
});

describe('toCsv', () => {
  it('writes a header and one row per listing with CRLF line endings', () => {
    const csv = toCsv([sample, sample]);
    const rows = readCsv(csv);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual([...DEFAULT_CSV_COLUMNS]);
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('flattens locations and salary', () => {
    const [header, row] = readCsv(toCsv([sample]));
    const cell = (name: string): string => row![header!.indexOf(name)]!;
    expect(cell('title')).toBe('Engineer, "Platform"');
    expect(cell('company')).toBe('Acme, Inc.');
    expect(cell('locations')).toBe('Austin, TX, US | London, GB');
    expect(cell('city')).toBe('Austin');
    expect(cell('region')).toBe('TX');
    expect(cell('country')).toBe('US');
    expect(cell('salary_min')).toBe('100000');
    expect(cell('salary_max')).toBe('120000');
    expect(cell('salary_currency')).toBe('USD');
    expect(cell('salary_period')).toBe('year');
    expect(cell('is_internship')).toBe('false');
    expect(cell('apply_url')).toBe('');
    expect(cell('posted_at')).toBe('2026-12-01T00:00:00.000Z');
  });

  it('quotes cells that contain quotes, delimiters or line breaks', () => {
    const csv = toCsv([sample], { columns: ['title', 'description'] });
    expect(csv).toBe('title,description\r\n"Engineer, ""Platform""","Line one\n\nLine two"\r\n');
    expect(readCsv(csv)[1]).toEqual(['Engineer, "Platform"', 'Line one\n\nLine two']);
  });

  it('neutralizes spreadsheet formulas in text cells', () => {
    const hostile = listing({
      title: '=HYPERLINK("http://evil.test","Apply")',
      company: '@SUM(A1)',
      department: '+1',
      team: '-2',
    });
    const [, row] = readCsv(
      toCsv([hostile], { columns: ['title', 'company', 'department', 'team'] }),
    );
    expect(row).toEqual(['\'=HYPERLINK("http://evil.test","Apply")', "'@SUM(A1)", "'+1", "'-2"]);
    const [, raw] = readCsv(toCsv([hostile], { columns: ['title'], sanitizeFormulas: false }));
    expect(raw).toEqual(['=HYPERLINK("http://evil.test","Apply")']);
  });

  it('supports other delimiters, line endings, a byte order mark and no header', () => {
    const tsv = toCsv([sample], {
      columns: ['title', 'company'],
      delimiter: '\t',
      eol: '\n',
      header: false,
      bom: true,
    });
    expect(tsv).toBe(
      '\ufeffEngineer, "Platform"'.replace('Engineer, "Platform"', '"Engineer, ""Platform"""') +
        '\tAcme, Inc.\n',
    );
    expect(toCsv([sample], { columns: ['company'], delimiter: ';' })).toBe(
      'company\r\nAcme, Inc.\r\n',
    );
  });

  it('keeps non-ASCII text intact', () => {
    const unicode = listing({ title: 'Développeur·se 🚀', company: '株式会社サンプル' });
    expect(readCsv(toCsv([unicode], { columns: ['title', 'company'] }))[1]).toEqual([
      'Développeur·se 🚀',
      '株式会社サンプル',
    ]);
  });

  it('writes only a header for no listings', () => {
    expect(toCsv([], { columns: ['id', 'title'] })).toBe('id,title\r\n');
    expect(toCsv([], { header: false })).toBe('');
  });

  it('rejects unknown columns and bad delimiters', () => {
    expect(() => toCsv([sample], { columns: ['nope' as never] })).toThrow(InputError);
    expect(() => toCsv([sample], { delimiter: '"' })).toThrow(InputError);
    expect(() => toCsv([sample], { delimiter: '||' })).toThrow(InputError);
  });
});
