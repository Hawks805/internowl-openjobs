import { describe, expect, it } from 'vitest';
import {
  detectSource,
  InputError,
  normalizeListing,
  OpenJobsError,
  ParseError,
  parseListings,
  processBatch,
} from '../src/index.js';
import { fixture, fixtureJson, NOW } from './helpers.js';

const ALL = ['greenhouse.json', 'lever.json', 'ashby.json', 'schema-org.html', 'generic.json'];

describe('detectSource', () => {
  it.each([
    ['greenhouse.json', 'greenhouse'],
    ['lever.json', 'lever'],
    ['ashby.json', 'ashby'],
    ['generic.json', 'generic'],
  ])('recognizes %s', (name, expected) => {
    expect(detectSource(fixtureJson(name))).toBe(expected);
    expect(detectSource(fixture(name))).toBe(expected);
  });

  it('recognizes HTML and JSON-LD as schema.org', () => {
    expect(detectSource(fixture('schema-org.html'))).toBe('schema-org');
    expect(detectSource({ '@context': 'https://schema.org', '@type': 'JobPosting' })).toBe(
      'schema-org',
    );
    expect(detectSource([{ '@type': 'JobPosting' }])).toBe('schema-org');
    expect(detectSource({ '@graph': [] })).toBe('schema-org');
  });

  it('recognizes single records and bare arrays', () => {
    const greenhouse = (fixtureJson('greenhouse.json') as { jobs: unknown[] }).jobs;
    expect(detectSource(greenhouse)).toBe('greenhouse');
    expect(detectSource(greenhouse[0])).toBe('greenhouse');
    expect(detectSource((fixtureJson('lever.json') as unknown[])[0])).toBe('lever');
    expect(detectSource((fixtureJson('ashby.json') as { jobs: unknown[] }).jobs)).toBe('ashby');
    expect(detectSource({ apiVersion: '1', jobs: [] })).toBe('ashby');
  });

  it('falls back to generic', () => {
    expect(detectSource([])).toBe('generic');
    expect(detectSource({})).toBe('generic');
    expect(detectSource(null)).toBe('generic');
    expect(detectSource('{broken')).toBe('generic');
    expect(detectSource([{ title: 'A', company: 'B' }])).toBe('generic');
  });
});

describe('parseListings', () => {
  it('dispatches to the named or detected parser', () => {
    expect(parseListings(fixtureJson('lever.json')).source).toBe('lever');
    expect(parseListings(fixtureJson('lever.json'), 'lever').listings).toHaveLength(3);
    expect(parseListings(fixtureJson('greenhouse.json'), 'auto').source).toBe('greenhouse');
    expect(parseListings(fixtureJson('ashby.json'), 'ashby').listings).toHaveLength(2);
    expect(parseListings(fixture('schema-org.html'), 'schema-org').listings).toHaveLength(1);
    expect(parseListings(fixtureJson('generic.json'), 'generic').listings).toHaveLength(2);
  });

  it('rejects unknown sources with a structured error', () => {
    try {
      parseListings([], 'workday' as never);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(OpenJobsError);
      expect((error as OpenJobsError).code).toBe('UNSUPPORTED_SOURCE');
      expect((error as OpenJobsError).details.supported).toContain('greenhouse');
    }
  });
});

describe('processBatch', () => {
  it('runs mixed formats through one pipeline', () => {
    const result = processBatch(
      ALL.map((name) => ({ payload: fixture(name), label: name })),
      { now: NOW },
    );
    expect(result.stats).toMatchObject({
      inputs: 5,
      parsed: 11,
      failed: 1,
      skipped: 1,
      duplicatesRemoved: 0,
      invalid: 0,
      expired: 0,
      output: 11,
    });
    expect(result.stats.durationMs).toBeGreaterThanOrEqual(0);
    expect(new Set(result.listings.map((listing) => listing.source))).toEqual(
      new Set(['greenhouse', 'lever', 'ashby', 'schema-org', 'generic']),
    );
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ input: 3, label: 'schema-org.html' });
    expect(result.errors[0]!.error).toBeInstanceOf(ParseError);
  });

  it('accepts a single input without an array', () => {
    expect(processBatch({ payload: fixtureJson('lever.json') }, { now: NOW }).stats.output).toBe(3);
  });

  it('removes duplicates across inputs and reports the groups', () => {
    const result = processBatch(
      [
        { payload: fixtureJson('lever.json') },
        { payload: fixtureJson('lever.json') },
        { payload: fixtureJson('ashby.json') },
      ],
      { now: NOW },
    );
    expect(result.stats).toMatchObject({ parsed: 8, duplicatesRemoved: 3, output: 5 });
    expect(result.duplicates).toHaveLength(3);
    const kept = processBatch(
      [{ payload: fixtureJson('lever.json') }, { payload: fixtureJson('lever.json') }],
      {
        now: NOW,
        dedupe: false,
      },
    );
    expect(kept.stats).toMatchObject({ duplicatesRemoved: 0, output: 6 });
  });

  it('passes dedupe options through', () => {
    const payload = [
      {
        title: 'Software Engineer, Backend Platform',
        company: 'Acme',
        location: 'Austin, TX',
        url: 'https://a.test/1',
      },
      {
        title: 'Software Engineer - Backend Platform Team',
        company: 'Acme',
        location: 'Austin, TX',
        url: 'https://a.test/2',
      },
    ];
    expect(processBatch({ payload }, { now: NOW }).stats.output).toBe(1);
    expect(processBatch({ payload }, { now: NOW, dedupe: { fuzzy: false } }).stats.output).toBe(2);
  });

  it('reports validation findings and can drop invalid listings', () => {
    const payload = [
      {
        title: 'Valid Role',
        company: 'Acme',
        location: 'Austin, TX',
        url: 'https://a.test/1',
        date_posted: '2026-12-01',
        description: 'x'.repeat(100),
      },
      { title: '', company: 'Acme', url: 'https://a.test/2' },
      { title: 'No Link', company: 'Acme' },
    ];
    const result = processBatch({ payload }, { now: NOW });
    expect(result.stats).toMatchObject({ parsed: 3, invalid: 2, output: 3 });
    expect(result.reports.map((report) => report.id)).toHaveLength(2);
    expect(result.reports.flatMap((report) => report.issues.map((issue) => issue.code))).toEqual(
      expect.arrayContaining(['missing_title', 'missing_url']),
    );

    const dropped = processBatch({ payload }, { now: NOW, dropInvalid: true });
    expect(dropped.listings.map((listing) => listing.title)).toEqual(['Valid Role']);
    expect(dropped.stats).toMatchObject({ invalid: 2, output: 1 });

    const unchecked = processBatch({ payload }, { now: NOW, validate: false, dropInvalid: true });
    expect(unchecked.stats).toMatchObject({ invalid: 0, output: 3 });
    expect(unchecked.reports).toEqual([]);

    const strict = processBatch({ payload }, { now: NOW, validate: { requiredFields: ['title'] } });
    expect(strict.stats.invalid).toBe(1);
  });

  it('counts and optionally drops expired listings', () => {
    const payload = [
      { title: 'Open Role', company: 'Acme', url: 'https://a.test/1', deadline: '2027-03-01' },
      { title: 'Closed Role', company: 'Acme', url: 'https://a.test/2', deadline: '2026-06-01' },
    ];
    expect(processBatch({ payload }, { now: NOW }).stats).toMatchObject({ expired: 1, output: 2 });
    const dropped = processBatch({ payload }, { now: NOW, dropExpired: true });
    expect(dropped.listings.map((listing) => listing.title)).toEqual(['Open Role']);
    expect(dropped.stats).toMatchObject({ expired: 1, output: 1 });
  });

  it('applies a time-to-live across the batch', () => {
    const payload = [
      { title: 'Old Role', company: 'Acme', url: 'https://a.test/1', date_posted: '2026-06-01' },
    ];
    expect(
      processBatch({ payload }, { now: NOW, defaultTtlDays: 30, dropExpired: true }).stats.output,
    ).toBe(0);
  });

  it('uses a per-input company over the batch-wide one', () => {
    const result = processBatch(
      [
        { payload: [{ id: 'a', text: 'Role A' }], source: 'lever', company: 'Input Co' },
        { payload: [{ id: 'b', text: 'Role B' }], source: 'lever' },
      ],
      { now: NOW, company: 'Batch Co' },
    );
    expect(result.listings.map((listing) => listing.company)).toEqual(['Input Co', 'Batch Co']);
  });

  it('collects failures and carries on', () => {
    const result = processBatch(
      [
        { payload: '{not json', label: 'broken.json' },
        { payload: 42, label: 'number' },
        null as never,
        { payload: fixtureJson('lever.json'), label: 'good' },
        {
          payload: {
            jobs: [
              'bad record',
              { id: 1, title: 'Fine', absolute_url: 'https://boards.greenhouse.io/x/jobs/1' },
            ],
          },
          source: 'greenhouse',
        },
      ],
      { now: NOW },
    );
    expect(result.stats).toMatchObject({ inputs: 5, parsed: 4, failed: 4, output: 4 });
    expect(result.errors.map((entry) => [entry.input, entry.label, entry.error.code])).toEqual([
      [0, 'broken.json', 'INVALID_INPUT'],
      [1, 'number', 'INVALID_INPUT'],
      [2, null, 'INVALID_INPUT'],
      [4, null, 'PARSE_FAILED'],
    ]);
  });

  it('stops at the first failure with failFast', () => {
    expect(() =>
      processBatch([{ payload: '{not json' }, { payload: fixtureJson('lever.json') }], {
        failFast: true,
      }),
    ).toThrow(InputError);
    expect(() =>
      processBatch({ payload: { jobs: ['bad'] }, source: 'greenhouse' }, { failFast: true }),
    ).toThrow(ParseError);
  });

  it('handles an empty batch and empty payloads', () => {
    expect(processBatch([], { now: NOW }).stats).toMatchObject({
      inputs: 0,
      parsed: 0,
      failed: 0,
      output: 0,
    });
    expect(processBatch({ payload: [] }, { now: NOW }).stats).toMatchObject({
      parsed: 0,
      failed: 0,
    });
    expect(processBatch({ payload: { jobs: [] } }, { now: NOW }).listings).toEqual([]);
  });

  it('survives hostile and malformed records', () => {
    const payload = [
      {
        title: { nested: 'object' },
        company: ['array'],
        location: 12345,
        url: 'javascript:alert(1)',
        salary: {},
        date_posted: 'never',
      },
      { title: 'x'.repeat(50_000), description: '<'.repeat(20_000), location: ','.repeat(500) },
      { title: '\u0000\u0007 Control \u200b Characters ', salary: '$'.repeat(1000) },
      { __proto__: { polluted: true }, title: 'Proto', constructor: 'x' },
      Object.create(null),
    ];
    const result = processBatch({ payload, source: 'generic' }, { now: NOW });
    expect(result.stats.parsed).toBe(5);
    expect(result.errors).toEqual([]);
    expect(result.listings[0]).toMatchObject({
      title: '',
      company: null,
      url: null,
      salary: null,
      postedAt: null,
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('normalizeListing', () => {
  it('produces a complete shape from a nearly empty draft', () => {
    const listing = normalizeListing({ source: 'generic' }, { now: NOW });
    expect(listing).toEqual({
      id: `generic:${listing.fingerprint}`,
      source: 'generic',
      sourceId: null,
      title: '',
      company: null,
      department: null,
      team: null,
      locations: [],
      workplaceType: 'unknown',
      employmentType: 'unknown',
      isInternship: false,
      salary: null,
      descriptionHtml: null,
      descriptionText: null,
      url: null,
      applyUrl: null,
      postedAt: null,
      updatedAt: null,
      expiresAt: null,
      fingerprint: listing.fingerprint,
    });
  });

  it('cleans inline fields', () => {
    const listing = normalizeListing(
      {
        source: 'generic',
        title: '  Senior&nbsp;Engineer <b>(Remote)</b>\n',
        company: 'Tom &amp; Co',
        sourceId: 99,
      },
      { now: NOW },
    );
    expect(listing).toMatchObject({
      title: 'Senior Engineer (Remote)',
      company: 'Tom & Co',
      sourceId: '99',
      id: 'generic:99',
    });
  });

  it('splits multi-location strings and drops repeats', () => {
    const listing = normalizeListing(
      {
        source: 'generic',
        title: 'A',
        locations: ['Austin, TX; Remote', 'Austin, Texas, USA', 'Denver, CO'],
      },
      { now: NOW },
    );
    expect(listing.locations.map((location) => location.city)).toEqual(['Austin', 'Denver']);
    expect(listing.workplaceType).toBe('remote');
  });

  it('honours the processing options', () => {
    const draft = {
      source: 'generic' as const,
      title: 'Analyst',
      locations: ['Austin, TX'],
      descriptionHtml:
        '<p>The pay for this role is $30 per hour. This role is fully remote. Apply by 03/04/2027.</p>',
      salary: null,
    };
    const defaults = normalizeListing(draft, { now: NOW });
    expect(defaults).toMatchObject({
      workplaceType: 'remote',
      salary: { min: 30, max: 30, currency: 'USD', period: 'hour' },
      expiresAt: '2027-03-04T23:59:59.000Z',
    });
    expect(defaults.descriptionHtml).toContain('<p>');

    const tuned = normalizeListing(draft, {
      now: NOW,
      extractSalaryFromDescription: false,
      scanDescriptionForWorkplace: false,
      detectDeadlineInText: false,
      keepDescriptionHtml: false,
      maxDescriptionLength: 10,
      assumeOnsiteWhenLocated: true,
    });
    expect(tuned).toMatchObject({
      workplaceType: 'onsite',
      salary: null,
      expiresAt: null,
      descriptionHtml: null,
      descriptionText: 'The pay fo',
    });

    expect(normalizeListing(draft, { now: NOW, dayFirst: true }).expiresAt).toBe(
      '2027-04-03T23:59:59.000Z',
    );
    expect(
      normalizeListing({ ...draft, salary: '$50,000' }, { now: NOW, defaultDollarCurrency: 'CAD' })
        .salary?.currency,
    ).toBe('CAD');
    expect(
      normalizeListing({ ...draft, salary: '$50,000' }, { now: NOW, inferSalaryPeriod: false })
        .salary?.period,
    ).toBeNull();
    expect(
      normalizeListing(
        { ...draft, url: 'http://a.test/j?ref=x' },
        { now: NOW, url: { forceHttps: true, stripParams: ['ref'] } },
      ).url,
    ).toBe('https://a.test/j');
  });

  it('applies a country hint to the primary location only when it lacks one', () => {
    expect(
      normalizeListing(
        { source: 'generic', title: 'A', locations: ['Munich'], countryHint: 'DE' },
        { now: NOW },
      ).locations[0],
    ).toMatchObject({
      city: 'Munich',
      countryCode: 'DE',
    });
    expect(
      normalizeListing(
        { source: 'generic', title: 'A', locations: ['Austin, TX'], countryHint: 'DE' },
        { now: NOW },
      ).locations[0],
    ).toMatchObject({
      countryCode: 'US',
    });
    expect(
      normalizeListing({ source: 'generic', title: 'A', countryHint: 'France' }, { now: NOW })
        .locations,
    ).toEqual([
      {
        raw: 'France',
        city: null,
        region: null,
        regionCode: null,
        country: 'France',
        countryCode: 'FR',
      },
    ]);
  });

  it('keeps text in any script intact', () => {
    const listing = normalizeListing(
      {
        source: 'generic',
        title: 'Ingénieur·e Logiciel – Zürich 🚀',
        company: '株式会社サンプル',
        descriptionHtml: '<p>مهندس برمجيات</p><p>Разработчик · 开发工程师</p>',
        locations: ['São Paulo, Brazil'],
      },
      { now: NOW },
    );
    expect(listing.title).toBe('Ingénieur·e Logiciel – Zürich 🚀');
    expect(listing.company).toBe('株式会社サンプル');
    expect(listing.descriptionText).toBe('مهندس برمجيات\n\nРазработчик · 开发工程师');
    expect(listing.locations[0]).toMatchObject({ city: 'São Paulo', countryCode: 'BR' });
  });
});
