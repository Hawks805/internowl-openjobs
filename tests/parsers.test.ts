import { describe, expect, it } from 'vitest';
import {
  extractJsonLd,
  InputError,
  parseAshby,
  parseGeneric,
  parseGreenhouse,
  parseLever,
  ParseError,
  parseSchemaOrg,
} from '../src/index.js';
import { fixture, fixtureJson, NOW } from './helpers.js';

const options = { now: NOW };

describe('parseGreenhouse', () => {
  const result = parseGreenhouse(fixtureJson('greenhouse.json'), options);
  const [intern, engineer, support] = result.listings;

  it('parses every job in the board response', () => {
    expect(result.listings).toHaveLength(3);
    expect(result.errors).toEqual([]);
    expect(result.skipped).toBe(0);
  });

  it('maps the core fields', () => {
    expect(intern).toMatchObject({
      id: 'greenhouse:7000001',
      source: 'greenhouse',
      sourceId: '7000001',
      title: 'Software Engineering Intern (Summer 2027)',
      company: 'Example Robotics, Inc.',
      department: 'Engineering',
      postedAt: '2026-11-02T15:00:00.000Z',
      updatedAt: '2026-11-18T14:15:00.000Z',
    });
  });

  it('unescapes the entity-escaped description', () => {
    expect(intern!.descriptionHtml).toContain('<div class="content-intro">');
    expect(intern!.descriptionText).toContain(
      "What you'll do\n\n- Write and test control software\n- Pair with a mentor",
    );
    expect(intern!.descriptionText).not.toMatch(/&lt;|<p>/);
  });

  it('converts pay ranges from cents and reads the period from the range title', () => {
    expect(intern!.salary).toEqual({ min: 38, max: 46, currency: 'USD', period: 'hour' });
    expect(engineer!.salary).toEqual({ min: 135000, max: 170000, currency: 'USD', period: 'year' });
  });

  it('falls back to a salary stated in the description', () => {
    expect(support!.salary).toMatchObject({
      min: 55000,
      max: 68000,
      currency: 'USD',
      period: 'year',
    });
  });

  it('reads custom metadata fields for workplace and employment type', () => {
    expect(intern).toMatchObject({
      workplaceType: 'hybrid',
      employmentType: 'internship',
      isInternship: true,
    });
  });

  it('classifies workplace from the location and the description', () => {
    expect(support!.workplaceType).toBe('remote');
    expect(engineer!.workplaceType).toBe('onsite');
  });

  it('canonicalizes URLs without losing the job selector', () => {
    expect(intern!.url).toBe('https://boards.greenhouse.io/examplerobotics/jobs/7000001');
    expect(engineer!.url).toBe('https://careers.example-robotics.test/jobs?gh_jid=7000002');
  });

  it('takes the expiry from application_deadline, then from the description', () => {
    expect(engineer!.expiresAt).toBe('2027-02-28T23:59:59.000Z');
    expect(intern!.expiresAt).toBe('2027-01-15T23:59:59.000Z');
    expect(support!.expiresAt).toBeNull();
  });

  it('accepts a JSON string, a bare array and a single job', () => {
    expect(parseGreenhouse(fixture('greenhouse.json'), options).listings).toHaveLength(3);
    const jobs = (fixtureJson('greenhouse.json') as { jobs: unknown[] }).jobs;
    expect(parseGreenhouse(jobs, options).listings).toHaveLength(3);
    expect(parseGreenhouse(jobs[0], options).listings).toHaveLength(1);
  });

  it('uses offices only when a job has no location of its own', () => {
    const listing = parseGreenhouse(
      {
        id: 1,
        title: 'Analyst',
        offices: [{ name: 'Denver HQ', location: 'Denver, Colorado, United States' }],
      },
      options,
    ).listings[0]!;
    expect(listing.locations[0]).toMatchObject({
      city: 'Denver',
      regionCode: 'CO',
      countryCode: 'US',
    });
  });

  it('handles list responses without content', () => {
    const listing = parseGreenhouse(
      {
        jobs: [
          {
            id: 9,
            title: 'Recruiter',
            location: { name: 'Austin, TX' },
            absolute_url: 'https://boards.greenhouse.io/x/jobs/9',
          },
        ],
      },
      options,
    ).listings[0]!;
    expect(listing).toMatchObject({
      descriptionText: null,
      descriptionHtml: null,
      salary: null,
      company: null,
    });
  });

  it('reports bad records and keeps going', () => {
    const mixed = parseGreenhouse(
      { jobs: [null, 'text', 42, [], { id: 5, title: 'Valid' }] },
      options,
    );
    expect(mixed.listings).toHaveLength(1);
    expect(mixed.errors).toHaveLength(4);
    expect(mixed.errors[0]).toBeInstanceOf(ParseError);
    expect(mixed.errors.map((error) => error.index)).toEqual([0, 1, 2, 3]);
    expect(mixed.errors[0]!.message).toContain('null');
  });

  it('returns nothing for an empty board', () => {
    expect(parseGreenhouse({ jobs: [], meta: { total: 0 } }, options)).toEqual({
      listings: [],
      errors: [],
      skipped: 0,
    });
  });

  it('throws InputError for unusable payloads', () => {
    expect(() => parseGreenhouse('{not json', options)).toThrow(InputError);
    expect(() => parseGreenhouse('', options)).toThrow(InputError);
    expect(() => parseGreenhouse(null, options)).toThrow(InputError);
    expect(() => parseGreenhouse(17, options)).toThrow(InputError);
  });
});

describe('parseLever', () => {
  const result = parseLever(fixtureJson('lever.json'), options);
  const [intern, engineer, coordinator] = result.listings;

  it('parses every posting', () => {
    expect(result.listings).toHaveLength(3);
    expect(result.errors).toEqual([]);
  });

  it('maps the core fields', () => {
    expect(intern).toMatchObject({
      id: 'lever:0a1b2c3d-1111-4222-8333-444455556666',
      title: 'Data Analyst Intern',
      department: 'Analytics',
      team: 'Growth Analytics',
      workplaceType: 'onsite',
      employmentType: 'internship',
      isInternship: true,
      postedAt: '2026-11-02T12:00:00.000Z',
      applyUrl: 'https://jobs.lever.co/northwind-labs/0a1b2c3d-1111-4222-8333-444455556666/apply',
    });
  });

  it('derives a company name from the board slug, unless one is supplied', () => {
    expect(intern!.company).toBe('Northwind Labs');
    const named = parseLever(fixtureJson('lever.json'), {
      ...options,
      company: 'Northwind Labs GmbH',
    });
    expect(named.listings[0]!.company).toBe('Northwind Labs GmbH');
  });

  it('reads every location and applies the country code', () => {
    expect(intern!.locations.map((location) => location.city)).toEqual(['New York', 'Chicago']);
    expect(engineer!.locations).toEqual([
      {
        raw: 'Berlin',
        city: 'Berlin',
        region: null,
        regionCode: null,
        country: 'Germany',
        countryCode: 'DE',
      },
    ]);
  });

  it('stitches description, lists and closing text together', () => {
    expect(intern!.descriptionText).toBe(
      [
        'Northwind Labs helps retailers forecast demand.',
        'Join us for a summer of real analysis work.',
        'What you will do',
        '- Build dashboards\n- Query large datasets with SQL',
        'What we look for',
        '- Pursuing a degree in a quantitative field\n- Curiosity',
        'Northwind Labs is an equal opportunity employer.',
      ].join('\n\n'),
    );
    expect(intern!.descriptionHtml).toContain('<h3>What you will do</h3>');
    expect(intern!.descriptionHtml).toContain('<ul><li>Build dashboards</li>');
  });

  it('reads structured salary ranges with their interval', () => {
    expect(intern!.salary).toEqual({ min: 28, max: 34, currency: 'USD', period: 'hour' });
    expect(engineer!.salary).toEqual({ min: 95000, max: 120000, currency: 'EUR', period: 'year' });
  });

  it('falls back to the salary description text', () => {
    expect(coordinator!.salary).toMatchObject({
      min: 24,
      max: 28,
      currency: 'CAD',
      period: 'hour',
    });
  });

  it('copes with sparse postings', () => {
    expect(coordinator).toMatchObject({
      department: null,
      employmentType: 'part_time',
      workplaceType: 'unknown',
      descriptionHtml: null,
      descriptionText: 'Keep our Toronto office running smoothly, three days a week.',
    });
    const bare = parseLever([{ id: 'x', text: 'Engineer' }], options).listings[0]!;
    expect(bare).toMatchObject({ company: null, locations: [], url: null, salary: null });
  });

  it('accepts both spellings of the on-site workplace type', () => {
    const types = parseLever(
      [
        { id: 'a', text: 'A', workplaceType: 'on-site' },
        { id: 'b', text: 'B', workplaceType: 'onsite' },
        { id: 'c', text: 'C', workplaceType: 'remote' },
      ],
      options,
    ).listings.map((listing) => listing.workplaceType);
    expect(types).toEqual(['onsite', 'onsite', 'remote']);
  });

  it('reports bad records and throws on unusable payloads', () => {
    expect(parseLever([{ id: 'a', text: 'A' }, 'oops'], options).errors).toHaveLength(1);
    expect(() => parseLever('[', options)).toThrow(InputError);
    expect(parseLever([], options).listings).toEqual([]);
  });
});

describe('parseAshby', () => {
  const result = parseAshby(fixtureJson('ashby.json'), options);
  const [intern, manager] = result.listings;

  it('skips unlisted postings by default', () => {
    expect(result.listings).toHaveLength(2);
    expect(result.skipped).toBe(1);
    const all = parseAshby(fixtureJson('ashby.json'), { ...options, includeUnlisted: true });
    expect(all.listings).toHaveLength(3);
    expect(all.skipped).toBe(0);
  });

  it('maps the core fields', () => {
    expect(intern).toMatchObject({
      id: 'ashby:11111111-2222-4333-8444-555555555555',
      title: 'Product Design Intern',
      company: 'Lumen Health',
      department: 'Design',
      team: 'Product Design',
      employmentType: 'internship',
      isInternship: true,
      workplaceType: 'onsite',
      postedAt: '2026-11-10T16:20:00.000Z',
      url: 'https://jobs.ashbyhq.com/lumen-health/11111111-2222-4333-8444-555555555555',
    });
  });

  it('uses postal addresses for primary and secondary locations', () => {
    expect(
      intern!.locations.map((location) => [
        location.city,
        location.regionCode,
        location.countryCode,
      ]),
    ).toEqual([
      ['San Francisco', 'CA', 'US'],
      ['Seattle', 'WA', 'US'],
    ]);
  });

  it('accepts the flat address shape shown in the documentation', () => {
    const listing = parseAshby(
      {
        jobs: [
          {
            id: 'a',
            title: 'A',
            location: 'Dublin',
            address: { addressLocality: 'Dublin', addressCountry: 'Ireland' },
          },
        ],
      },
      options,
    ).listings[0]!;
    expect(listing.locations[0]).toMatchObject({ city: 'Dublin', countryCode: 'IE' });
  });

  it('reads salary from summary components, then tiers, then the summary text', () => {
    expect(intern!.salary).toEqual({ min: 40, max: 48, currency: 'USD', period: 'hour' });
    expect(manager!.salary).toEqual({ min: 150000, max: 190000, currency: 'EUR', period: 'year' });
    const textOnly = parseAshby(
      {
        jobs: [
          {
            id: 'a',
            title: 'A',
            compensation: { scrapeableCompensationSalarySummary: '£60K - £75K' },
          },
        ],
      },
      options,
    ).listings[0]!;
    expect(textOnly.salary).toMatchObject({
      min: 60000,
      max: 75000,
      currency: 'GBP',
      period: 'year',
    });
  });

  it('keeps non-country regions as text', () => {
    expect(manager!.locations[0]).toMatchObject({ country: 'European Union', countryCode: null });
    expect(manager!.workplaceType).toBe('remote');
  });

  it('uses isRemote only when workplaceType is missing', () => {
    const listings = parseAshby(
      {
        jobs: [
          { id: 'a', title: 'A', location: 'Lisbon', isRemote: true },
          { id: 'b', title: 'B', location: 'Lisbon', isRemote: true, workplaceType: 'Hybrid' },
          { id: 'c', title: 'C', location: 'Lisbon', isRemote: false },
        ],
      },
      options,
    ).listings;
    expect(listings.map((listing) => listing.workplaceType)).toEqual([
      'remote',
      'hybrid',
      'onsite',
    ]);
  });

  it('recovers the id from the job URL when the field is absent', () => {
    const listing = parseAshby(
      {
        jobs: [
          {
            title: 'A',
            jobUrl: 'https://jobs.ashbyhq.com/acme/0f0f0f0f-1111-4222-8333-444444444444',
          },
        ],
      },
      options,
    ).listings[0]!;
    expect(listing.sourceId).toBe('0f0f0f0f-1111-4222-8333-444444444444');
    expect(listing.company).toBe('Acme');
  });

  it('accepts a JSON string and reports bad records', () => {
    expect(parseAshby(fixture('ashby.json'), options).listings).toHaveLength(2);
    expect(parseAshby({ jobs: [7] }, options).errors).toHaveLength(1);
    expect(() => parseAshby(undefined, options)).toThrow(InputError);
  });
});

describe('parseSchemaOrg', () => {
  const result = parseSchemaOrg(fixture('schema-org.html'), options);
  const posting = result.listings[0]!;

  it('finds the JobPosting among the JSON-LD blocks of a page', () => {
    expect(result.listings).toHaveLength(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]!.message).toBe('JSON-LD block 2 is not valid JSON');
  });

  it('maps the posting', () => {
    expect(posting).toMatchObject({
      id: 'schema-org:OB-2231',
      title: 'Research Intern, Computational Biology',
      company: 'Orchard Biosciences',
      employmentType: 'internship',
      isInternship: true,
      salary: { min: 32, max: 38, currency: 'USD', period: 'hour' },
      url: 'https://orchard-bio.test/careers/ob-2231',
      postedAt: '2026-12-01T00:00:00.000Z',
      expiresAt: '2027-02-15T23:59:00.000Z',
    });
    expect(posting.locations).toEqual([
      {
        raw: 'Cambridge, MA, US',
        city: 'Cambridge',
        region: 'Massachusetts',
        regionCode: 'MA',
        country: 'United States',
        countryCode: 'US',
      },
    ]);
  });

  it('accepts objects, arrays, @graph documents and JSON strings', () => {
    const node = {
      '@context': 'https://schema.org',
      '@type': 'JobPosting',
      title: 'Line Cook',
      hiringOrganization: 'Corner Bistro',
      jobLocation: { '@type': 'Place', address: 'Madison, WI' },
    };
    expect(parseSchemaOrg(node, options).listings).toHaveLength(1);
    expect(parseSchemaOrg([node, node], options).listings).toHaveLength(2);
    expect(
      parseSchemaOrg(
        { '@context': 'https://schema.org', '@graph': [{ '@type': 'WebSite' }, node] },
        options,
      ).listings,
    ).toHaveLength(1);
    expect(parseSchemaOrg(JSON.stringify(node), options).listings[0]).toMatchObject({
      title: 'Line Cook',
      company: 'Corner Bistro',
    });
    expect(parseSchemaOrg(node, options).listings[0]!.locations[0]).toMatchObject({
      city: 'Madison',
      regionCode: 'WI',
    });
  });

  it('recognizes type URLs and type lists', () => {
    expect(
      parseSchemaOrg({ '@type': 'http://schema.org/JobPosting', title: 'A' }, options).listings,
    ).toHaveLength(1);
    expect(
      parseSchemaOrg({ '@type': ['Thing', 'JobPosting'], title: 'A' }, options).listings,
    ).toHaveLength(1);
    expect(parseSchemaOrg({ '@type': 'Article', title: 'A' }, options).listings).toHaveLength(0);
  });

  it('reads remote postings from jobLocationType and applicantLocationRequirements', () => {
    const listing = parseSchemaOrg(
      {
        '@type': 'JobPosting',
        title: 'Support Engineer',
        jobLocationType: 'TELECOMMUTE',
        applicantLocationRequirements: { '@type': 'Country', name: 'Canada' },
      },
      options,
    ).listings[0]!;
    expect(listing.workplaceType).toBe('remote');
    expect(listing.locations[0]).toMatchObject({ city: null, countryCode: 'CA' });
  });

  it.each([
    [
      { baseSalary: 52000, salaryCurrency: 'USD' },
      { min: 52000, max: 52000, currency: 'USD', period: 'year' },
    ],
    [
      {
        baseSalary: {
          '@type': 'MonetaryAmount',
          currency: 'GBP',
          value: { value: 30000, unitText: 'YEAR' },
        },
      },
      { min: 30000, max: 30000, currency: 'GBP', period: 'year' },
    ],
    [
      {
        baseSalary: {
          '@type': 'MonetaryAmount',
          currency: 'EUR',
          minValue: 3000,
          maxValue: 3500,
          unitText: 'MONTH',
        },
      },
      { min: 3000, max: 3500, currency: 'EUR', period: 'month' },
    ],
    [
      { baseSalary: { currency: 'USD', value: 21.5, unitText: 'HOUR' } },
      { min: 21.5, max: 21.5, currency: 'USD', period: 'hour' },
    ],
    [
      { baseSalary: '$70,000 - $80,000 per year' },
      { min: 70000, max: 80000, currency: 'USD', period: 'year' },
    ],
    [
      {
        estimatedSalary: {
          currency: 'USD',
          value: { minValue: 60000, maxValue: 70000, unitText: 'YEAR' },
        },
      },
      { min: 60000, max: 70000, currency: 'USD', period: 'year' },
    ],
  ])('reads baseSalary shape %#', (fields, expected) => {
    const listing = parseSchemaOrg({ '@type': 'JobPosting', title: 'A', ...fields }, options)
      .listings[0]!;
    expect(listing.salary).toMatchObject(expected);
  });

  it('tolerates identifiers, organizations and titles in different shapes', () => {
    const listing = parseSchemaOrg(
      {
        '@type': 'JobPosting',
        name: 'Fallback Name',
        identifier: 'REQ-9',
        hiringOrganization: { '@type': 'Person', name: 'Dana Smith' },
      },
      options,
    ).listings[0]!;
    expect(listing).toMatchObject({
      title: 'Fallback Name',
      sourceId: 'REQ-9',
      company: 'Dana Smith',
    });
  });

  it('returns nothing for pages without postings', () => {
    const ld = '<script type="application/ld+json">{"@type":"WebSite","name":"x"}</script>';
    expect(parseSchemaOrg(`<html><body>${ld}</body></html>`, options)).toEqual({
      listings: [],
      errors: [],
      skipped: 0,
    });
    // Text that is neither JSON nor a page with structured data is an error,
    // not an empty result.
    const junk = parseSchemaOrg('<html><body>No jobs here</body></html>', options);
    expect(junk.listings).toEqual([]);
    expect(junk.errors).toHaveLength(1);
    expect(junk.errors[0]!.message).toMatch(/neither JSON nor HTML/);
    expect(parseSchemaOrg('j\u0000u\u0000n\u0000k\u0000', options).errors[0]!.message).toMatch(
      /UTF-16/,
    );
    expect(parseSchemaOrg(null, options).listings).toEqual([]);
    expect(parseSchemaOrg({}, options).listings).toEqual([]);
  });

  it('reports invalid JSON strings as errors rather than throwing', () => {
    const broken = parseSchemaOrg('{"@type": "JobPosting", ', options);
    expect(broken.listings).toEqual([]);
    expect(broken.errors).toHaveLength(1);
  });
});

describe('extractJsonLd', () => {
  it('reads scripts regardless of attribute order and quoting', () => {
    const html = `
      <script id="a" type='application/ld+json'>{"a":1}</script>
      <SCRIPT TYPE=application/ld+json>{"b":2}</SCRIPT>
      <script type="text/javascript">var c = 3;</script>
      <script type="application/ld+json">   </script>`;
    expect(extractJsonLd(html)).toEqual({ blocks: [{ a: 1 }, { b: 2 }], errors: [] });
  });
});

describe('parseGeneric', () => {
  const result = parseGeneric(fixtureJson('generic.json'), options);
  const [coop, warehouse] = result.listings;

  it('matches field names regardless of case and separators', () => {
    expect(coop).toMatchObject({
      id: 'generic:A-17',
      title: 'Marketing Co-op',
      company: 'Harbor & Vine LLC',
      employmentType: 'internship',
      isInternship: true,
      url: 'https://harborandvine.test/jobs/a-17',
      postedAt: '2026-11-20T00:00:00.000Z',
      expiresAt: '2027-01-31T23:59:59.000Z',
      salary: { min: 22, max: 26, currency: 'USD', period: 'hour' },
    });
  });

  it('assembles a location from separate city, state and country columns', () => {
    expect(coop!.locations[0]).toMatchObject({
      city: 'Portland',
      regionCode: 'OR',
      countryCode: 'US',
    });
  });

  it('reads nested location objects, split salary columns and boolean-like flags', () => {
    expect(warehouse).toMatchObject({
      employmentType: 'full_time',
      workplaceType: 'onsite',
      salary: { min: 41000, max: 47000, currency: 'USD', period: 'year' },
    });
    expect(warehouse!.locations[0]).toMatchObject({
      city: 'Reno',
      regionCode: 'NV',
      countryCode: 'US',
    });
  });

  it('honours a custom field map with dot paths and fallbacks', () => {
    const listing = parseGeneric(
      [
        {
          meta: { headline: 'Night Auditor' },
          org: { display: 'Pine Lodge' },
          where: 'Bend, OR',
          web: 'https://pinelodge.test/j/1',
        },
      ],
      {
        ...options,
        fieldMap: {
          title: ['meta.missing', 'meta.headline'],
          company: 'org.display',
          location: 'where',
          url: 'web',
        },
      },
    ).listings[0]!;
    expect(listing).toMatchObject({
      title: 'Night Auditor',
      company: 'Pine Lodge',
      url: 'https://pinelodge.test/j/1',
    });
    expect(listing.locations[0]!.city).toBe('Bend');
  });

  it('does not fall back to aliases for a mapped field', () => {
    const listing = parseGeneric([{ title: 'Alias Title', other: '' }], {
      ...options,
      fieldMap: { title: 'other' },
    }).listings[0]!;
    expect(listing.title).toBe('');
  });

  it('accepts arrays, wrappers, single records and JSON strings', () => {
    const record = { title: 'Cashier', company: 'Corner Shop' };
    expect(parseGeneric([record], options).listings).toHaveLength(1);
    expect(parseGeneric(record, options).listings).toHaveLength(1);
    for (const key of ['jobs', 'data', 'results', 'items', 'listings', 'postings', 'records']) {
      expect(parseGeneric({ [key]: [record, record] }, options).listings).toHaveLength(2);
    }
    expect(parseGeneric(JSON.stringify([record]), options).listings[0]!.title).toBe('Cashier');
  });

  it('reads location lists, salary objects and company objects', () => {
    const listing = parseGeneric(
      [
        {
          title: 'Driver',
          company: { name: 'Fleet Co' },
          locations: ['Tulsa, OK', { name: 'Dallas, TX' }, { city: 'Omaha', state: 'NE' }],
          salary: { min: 20, max: 24, currency: 'USD', interval: 'hour' },
          remote: true,
        },
      ],
      options,
    ).listings[0]!;
    expect(listing.company).toBe('Fleet Co');
    expect(listing.locations.map((location) => location.city)).toEqual([
      'Tulsa',
      'Dallas',
      'Omaha',
    ]);
    expect(listing.salary).toEqual({ min: 20, max: 24, currency: 'USD', period: 'hour' });
    expect(listing.workplaceType).toBe('remote');
  });

  it('produces a listing with an empty title for an empty record', () => {
    const empty = parseGeneric([{}], options);
    expect(empty.errors).toEqual([]);
    expect(empty.listings[0]).toMatchObject({ title: '', company: null, locations: [], url: null });
  });

  it('reports non-object records', () => {
    const mixed = parseGeneric([{ title: 'A' }, 'b', null], options);
    expect(mixed.listings).toHaveLength(1);
    expect(mixed.errors).toHaveLength(2);
  });
});
