import { describe, expect, it } from 'vitest';
import {
  areDuplicates,
  classifyEmploymentType,
  classifyInternship,
  classifyWorkplace,
  cleanHtml,
  decodeEntities,
  dedupeListings,
  detectCurrency,
  detectExpiration,
  detectSource,
  extractJsonLd,
  findSalaryInText,
  isOpenJobsError,
  normalizeCompanyName,
  normalizeListing,
  normalizePeriod,
  normalizeUrl,
  parseLocation,
  parseSalary,
  processBatch,
  splitLocations,
  toCsv,
  toIsoDate,
} from '../src/index.js';
import { NOW, listing } from './helpers.js';

/**
 * Regression tests for defects found in the pre-release review. Each block
 * names the failure it guards against.
 */

function elapsed(run: () => unknown): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

/**
 * Runs `run` on an input of size n and of size 4n. Linear work takes about 4
 * times as long; quadratic work takes about 16 times as long. The generous
 * absolute floor keeps slow CI machines from failing the ratio on noise.
 */
function expectLinear(make: (n: number) => () => unknown, n = 20_000): void {
  make(n)(); // warm up
  const small = Math.min(elapsed(make(n)), elapsed(make(n)));
  const large = Math.min(elapsed(make(n * 4)), elapsed(make(n * 4)));
  expect(large, `${small.toFixed(1)} ms -> ${large.toFixed(1)} ms`).toBeLessThan(
    Math.max(small * 10, 250),
  );
}

describe('hostile input stays linear', () => {
  const cases: Array<[string, (n: number) => () => unknown]> = [
    ['cleanHtml: unclosed <li', (n) => () => cleanHtml('<li '.repeat(n))],
    ['cleanHtml: unclosed <p', (n) => () => cleanHtml('<p '.repeat(n))],
    ['cleanHtml: unclosed <a', (n) => () => cleanHtml('<a'.repeat(n))],
    ['cleanHtml: unclosed <!', (n) => () => cleanHtml('<!'.repeat(n))],
    ['cleanHtml: nested <svg>', (n) => () => cleanHtml('<svg>'.repeat(n))],
    ['cleanHtml: unclosed comments', (n) => () => cleanHtml('<!--'.repeat(n))],
    ['cleanHtml: unclosed <script', (n) => () => cleanHtml('<script '.repeat(n))],
    ['cleanHtml: lone brackets', (n) => () => cleanHtml('<'.repeat(n) + '>')],
    ['cleanHtml: quotes in a tag', (n) => () => cleanHtml('<a "'.repeat(n) + '>')],
    ['decodeEntities: ampersands', (n) => () => decodeEntities('&'.repeat(n))],
    ['parseSalary: digit run', (n) => () => parseSalary('1'.repeat(n) + 'x')],
    ['findSalaryInText: digit run', (n) => () => findSalaryInText('$' + '1'.repeat(n))],
    ['findSalaryInText: digits and commas', (n) => () => findSalaryInText('1,'.repeat(n))],
    ['parseLocation: open parentheses', (n) => () => parseLocation('('.repeat(n))],
    ['parseLocation: space run', (n) => () => parseLocation('a' + ' '.repeat(n) + 'b')],
    ['parseLocation: comma run', (n) => () => parseLocation('a' + ','.repeat(n) + 'b')],
    ['splitLocations: space run', (n) => () => splitLocations('a' + ' '.repeat(n) + 'b')],
    [
      'detectExpiration: space run',
      (n) => () => detectExpiration({ text: 'deadline' + ' '.repeat(n) + 'x' }, { now: NOW }),
    ],
    [
      'detectExpiration: line separators',
      (n) => () => detectExpiration({ text: 'deadline' + '\u2028'.repeat(n) + 'x' }, { now: NOW }),
    ],
    ['extractJsonLd: unclosed scripts', (n) => () => extractJsonLd('<script '.repeat(n))],
    [
      'extractJsonLd: unclosed ld+json scripts',
      (n) => () => extractJsonLd('<script type=application/ld+json>'.repeat(n)),
    ],
    ['normalizeUrl: long path', (n) => () => normalizeUrl('https://a.test/' + '/'.repeat(n))],
    ['toIsoDate: long digits', (n) => () => toIsoDate('1'.repeat(n))],
    ['classifyWorkplace: long title', (n) => () => classifyWorkplace({ title: 'not '.repeat(n) })],
    [
      'classifyInternship: long title',
      (n) => () => classifyInternship({ title: 'manager '.repeat(n) }),
    ],
    [
      'classifyEmploymentType: long title',
      (n) => () => classifyEmploymentType({ title: '('.repeat(n) }),
    ],
  ];
  it.each(cases)('%s', (_name, make) => {
    expectLinear(make);
  });

  it('processes a record whose every field is hostile in bounded time', () => {
    const big = (unit: string): string => unit.repeat(100_000);
    const record = {
      title: big('<a'),
      company: big('&'),
      location: big('( '),
      salary: big('1'),
      description: big('<li ') + 'deadline' + big(' ') + big('1,'),
      url: 'https://a.test/' + big('/'),
      posted: big('1'),
    };
    const took = elapsed(() =>
      processBatch({ payload: [record], source: 'generic' }, { now: NOW }),
    );
    expect(took).toBeLessThan(2000);
  });

  it('dedupes thousands of same-company listings in bounded time', () => {
    const many: ReturnType<typeof listing>[] = [];
    for (let i = 0; i < 4000; i++) {
      many.push(
        listing({
          title: i % 2 ? 'Software Engineer' : `Engineer ${i}`,
          url: `https://x.test/${i}`,
          descriptionText: `Opening number ${i}. ${'alpha beta gamma delta epsilon zeta eta theta '.repeat(3)} unique${i} token${i * 7} word${i * 13} other${i * 17} thing${i * 19} more${i * 23} again${i * 29} extra${i * 31} final${i * 37} close${i * 41} done${i * 43} over${i * 47}`,
        }),
      );
    }
    const took = elapsed(() => dedupeListings(many));
    expect(took).toBeLessThan(3000);
  });
});

describe('lookups do not reach inherited properties', () => {
  it.each(['Constructor', '__proto__', 'Remote - constructor', 'toString', 'hasOwnProperty'])(
    'parseLocation(%j) does not throw',
    (text) => {
      expect(() => parseLocation(text)).not.toThrow();
    },
  );

  it('keeps a record whose location is "constructor"', () => {
    const result = processBatch(
      {
        payload: [{ title: 'Engineer', company: 'Acme', location: 'constructor' }],
        source: 'generic',
      },
      { now: NOW },
    );
    expect(result.stats).toMatchObject({ parsed: 1, failed: 0 });
  });

  it.each(['&constructor;', '&toString;', '&valueOf;', '&__proto__;', '&hasOwnProperty;'])(
    'decodeEntities leaves %s alone',
    (entity) => {
      expect(decodeEntities(`Sales ${entity} Marketing`)).toBe(`Sales ${entity} Marketing`);
    },
  );

  it('rejects CSV columns that only exist on Object.prototype', () => {
    for (const column of ['constructor', 'toString', '__proto__']) {
      expect(() => toCsv([listing()], { columns: [column as never] })).toThrow(
        /Unknown CSV column/,
      );
    }
  });

  it('is not polluted by __proto__ keys in input', () => {
    const payload = JSON.parse(
      '[{"title":"Engineer","company":"Acme","__proto__":{"polluted":true}}]',
    );
    processBatch({ payload, source: 'generic' }, { now: NOW });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('cleanHtml leaves no tag behind', () => {
  it.each([
    ['<<b>script>alert(1)<<b>/script>'],
    ['<<!x>script>alert(2)<<!x>/script>'],
    ['<scr<script>ipt>alert(3)</scr</script>ipt>'],
    ['<SCRIPT SRC=x>alert(4)</SCRIPT >'],
    ['<script>alert(5)'],
    ['<<b>img src=x onerror=alert(6)>'],
    ['<svg><svg></svg>leak</svg>ok'],
    ['<style>p{color:red}</style><p>ok</p>'],
    ['<iframe src="https://evil.test"></iframe>ok'],
  ])('%s', (input) => {
    const text = cleanHtml(input);
    expect(text).not.toMatch(/<\/?(?:script|img|svg|style|iframe)\b/i);
    expect(text).not.toMatch(/alert\(|leak|color:red/);
  });

  it('strips markup from titles and companies as well', () => {
    const result = normalizeListing(
      {
        source: 'generic',
        title: '<<b>img src=x onerror=alert(1)>Engineer',
        company: '<b>Acme</b>',
      },
      { now: NOW },
    );
    expect(result.title).not.toMatch(/<img/i);
    expect(result.title).toContain('Engineer');
    expect(result.company).toBe('Acme');
  });

  it('keeps angle brackets that are not HTML', () => {
    expect(cleanHtml('if x < y and y > z')).toBe('if x < y and y > z');
    expect(
      cleanHtml('generics like List<String> or Map<K, V> matter. Email <jobs@acme.test> now.'),
    ).toBe('generics like List<String> or Map<K, V> matter. Email <jobs@acme.test> now.');
    expect(cleanHtml('<p>Use List<String> here</p>')).toBe('Use List<String> here');
    const titled = normalizeListing(
      { source: 'generic', title: 'Engineer <Backend>' },
      { now: NOW },
    );
    expect(titled.title).toBe('Engineer <Backend>');
    expect(
      normalizeListing({ source: 'generic', title: 'C<T> Developer' }, { now: NOW }).title,
    ).toBe('C<T> Developer');
  });

  it('handles > inside a quoted attribute', () => {
    expect(cleanHtml('<p title="a>b">text</p>')).toBe('text');
    expect(cleanHtml('<a href=\'x>y\' class="z">link</a>')).toBe('link');
  });

  it('does not mistake prose about a tag for escaped markup', () => {
    expect(cleanHtml('Experience with the &lt;canvas&gt; element')).toBe(
      'Experience with the <canvas> element',
    );
  });

  it('decodes escaped text into characters, which callers must escape again', () => {
    // Documented behaviour: the result is plain text, not safe HTML.
    expect(cleanHtml('<p>&lt;b&gt;bold&lt;/b&gt; is how you write bold</p>')).toBe(
      '<b>bold</b> is how you write bold',
    );
  });

  it('does not split a surrogate pair when truncating', () => {
    const text = cleanHtml('ab😀cd', { maxLength: 3 });
    expect(text).toBe('ab');
    expect(cleanHtml('ab😀cd', { maxLength: 4 })).toBe('ab😀');
  });
});

describe('parseSalary reads only what is pay', () => {
  it.each([
    ['$65,000 per year (2 openings)', 65000, 65000, 'year'],
    ['$65,000/yr + 15 days PTO', 65000, 65000, 'year'],
    ['$60/hr W2', 60, 60, 'hour'],
    ['$60/hr on 1099', 60, 60, 'hour'],
    ['L4: $150,000 - $180,000', 150000, 180000, 'year'],
    ['Grade 7 - $45,000', 45000, 45000, 'year'],
    ['$30/hr; 2026 summer', 30, 30, 'hour'],
    ['$60,000 per year (approximately $29 per hour)', 60000, 60000, 'year'],
    ['$70,000 annually; 37.5 hours weekly', 70000, 70000, 'year'],
    ['$50,000 a year, paid monthly', 50000, 50000, 'year'],
    ['$18.125/hour', 18.13, 18.13, 'hour'],
    ['$18.50 - $22.75 per hour', 18.5, 22.75, 'hour'],
    ['50000USD', 50000, 50000, 'year'],
    ['20USD/hour', 20, 20, 'hour'],
    ['$25hr', 25, 25, 'hour'],
    ['100000EUR - 120000EUR', 100000, 120000, 'year'],
    ['45.000 € pro Jahr', 45000, 45000, 'year'],
    ['between $50k and $70k', 50000, 70000, 'year'],
    ['12 LPA', 1200000, 1200000, 'year'],
  ])('%j', (text, min, max, period) => {
    expect(parseSalary(text)).toMatchObject({ min, max, period });
  });

  it.each(['FY2026 budget', '7-8 figures', 'Level 3', 'Competitive', '401k and 4% match'])(
    'returns null for %j',
    (text) => {
      expect(parseSalary(text)).toBeNull();
    },
  );

  it('has no period for pay cycles it cannot express', () => {
    expect(normalizePeriod('biweekly')).toBeNull();
    expect(normalizePeriod('bi-weekly')).toBeNull();
    expect(normalizePeriod('semi-monthly')).toBeNull();
  });
});

describe('detectCurrency ignores ordinary words and state codes', () => {
  it.each([
    ["It's $20/hr", 'USD'],
    ['Pays a $25/hr rate', 'USD'],
    ['up to a $70,000 salary', 'USD'],
    ['San Diego, CA $80,000 - $100,000', 'USD'],
    ['based in the USA $80,000', 'USD'],
    ['C$80,000', 'CAD'],
    ['CA$80,000', 'CAD'],
    ['A$90,000', 'AUD'],
    ['S$6,000 per month', 'SGD'],
    ['R$10.000', 'BRL'],
    ['CAD $80,000', 'CAD'],
  ])('%j is %s', (text, code) => {
    expect(detectCurrency(text)).toBe(code);
  });

  it('applies the same rule inside descriptions', () => {
    expect(
      findSalaryInText('Location: San Francisco, CA\n$120,000 - $150,000 per year'),
    ).toMatchObject({ currency: 'USD', min: 120000, max: 150000 });
  });
});

describe('findSalaryInText skips money that is not pay', () => {
  it.each([
    'You will manage a $500,000 annual budget.',
    'We offer $10,000 per year tuition reimbursement.',
    'Our customers generate over $1M per year in revenue.',
    '$1,000 a month housing stipend',
    '$250 per week travel stipend',
    'We raised $5M to $8M in funding last year.',
  ])('%j', (text) => {
    expect(findSalaryInText(text)).toBeNull();
  });

  it('still finds pay next to an unrelated benefit', () => {
    expect(
      findSalaryInText('Interns are paid $28 per hour and receive housing support.'),
    ).toMatchObject({ min: 28, period: 'hour' });
  });
});

describe('parseLocation', () => {
  it.each([
    ['Tel Aviv, IL', 'Tel Aviv', null, 'IL'],
    ['Bangalore, IN', 'Bangalore', null, 'IN'],
    ['Amsterdam, NL', 'Amsterdam', null, 'NL'],
    ['Toronto, CA', 'Toronto', null, 'CA'],
    ['Berlin, DE', 'Berlin', null, 'DE'],
    ['Lima, PE', 'Lima', null, 'PE'],
    ['Bogotá, CO', 'Bogotá', null, 'CO'],
    ['Tbilisi, Georgia', 'Tbilisi', null, 'GE'],
    ['Atlanta, Georgia', 'Atlanta', 'GA', 'US'],
    ['Atlanta, Fulton County, Georgia', 'Atlanta, Fulton County', 'GA', 'US'],
    ['Wilmington, DE', 'Wilmington', 'DE', 'US'],
    ['Springfield, IL', 'Springfield', 'IL', 'US'],
    ['Austin, Tx', 'Austin', 'TX', 'US'],
    ['austin, tx', 'austin', 'TX', 'US'],
    ['paris, fr', 'paris', null, 'FR'],
    ['London EC1A 1BB', 'London', null, null],
    ['100% Remote', null, null, null],
    ['Remote - EU', null, null, null],
  ])('%j', (text, city, regionCode, countryCode) => {
    expect(parseLocation(text)).toMatchObject({ city, regionCode, countryCode });
  });

  it('lets the source country settle an ambiguous code', () => {
    const result = normalizeListing(
      { source: 'lever', title: 'Engineer', locations: ['Haifa Bay, IL'], countryHint: 'IL' },
      { now: NOW },
    );
    expect(result.locations[0]).toMatchObject({
      city: 'Haifa Bay',
      regionCode: null,
      countryCode: 'IL',
      country: 'Israel',
    });
    const american = normalizeListing(
      { source: 'lever', title: 'Engineer', locations: ['Chicago, IL'], countryHint: 'US' },
      { now: NOW },
    );
    expect(american.locations[0]).toMatchObject({ regionCode: 'IL', countryCode: 'US' });
  });
});

describe('toIsoDate', () => {
  it.each([
    ['5-Jan-2026', '2026-01-05T00:00:00.000Z'],
    ['05-Jan-2026', '2026-01-05T00:00:00.000Z'],
    ['12-31-2026', '2026-12-31T00:00:00.000Z'],
    ['05-01-2026', '2026-05-01T00:00:00.000Z'],
    ['2026/01/05', '2026-01-05T00:00:00.000Z'],
    ['Monday, January 5, 2026', '2026-01-05T00:00:00.000Z'],
    ['Mon, 05 Jan 2026 10:00:00 GMT', '2026-01-05T10:00:00.000Z'],
    ['2026-01-05T10:00:00+01', '2026-01-05T09:00:00.000Z'],
    ['2026-01-05T10:00:00+0530', '2026-01-05T04:30:00.000Z'],
  ])('%j', (text, iso) => {
    expect(toIsoDate(text)).toBe(iso);
  });

  it('honours dayFirst for hyphenated dates', () => {
    expect(toIsoDate('05-01-2026', { dayFirst: true })).toBe('2026-01-05T00:00:00.000Z');
  });

  it.each([
    'Room 12 GMT',
    '7 UTC',
    '2026-01-05T10:00:00+99:99',
    '2026-01-05T10:00:00+15:00',
    'x'.repeat(500),
  ])('rejects %j', (text) => {
    expect(toIsoDate(text)).toBeNull();
  });
});

describe('detectExpiration', () => {
  it('does not read the year of a month-and-year deadline as a day', () => {
    expect(detectExpiration({ text: 'Apply by May 2026' }, { now: NOW }).expiresAt).toBeNull();
    expect(
      detectExpiration({ text: 'Applications close on June 2026' }, { now: NOW }).expiresAt,
    ).toBeNull();
  });

  it('treats a yearless deadline that just passed as passed', () => {
    const now = new Date('2026-03-05T12:00:00Z');
    const result = detectExpiration({ text: 'Apply by March 1' }, { now });
    expect(result.expiresAt).toBe('2026-03-01T23:59:59.000Z');
    expect(result.isExpired).toBe(true);
  });

  it('reads a yearless deadline early next year as upcoming', () => {
    const result = detectExpiration({ text: 'Apply by January 15' }, { now: NOW });
    expect(result.expiresAt).toBe('2027-01-15T23:59:59.000Z');
    expect(result.isExpired).toBe(false);
  });

  it('anchors a yearless deadline on the posting date when there is one', () => {
    const result = detectExpiration(
      { text: 'Apply by March 15', postedAt: '2026-02-01T00:00:00.000Z' },
      { now: NOW },
    );
    expect(result.expiresAt).toBe('2026-03-15T23:59:59.000Z');
  });
});

describe('classifyWorkplace', () => {
  it.each([
    [{ hint: 'Not remote' }, 'unknown'],
    [{ hint: 'Non-remote' }, 'unknown'],
    [{ hint: 'Remote: No' }, 'unknown'],
    [{ hint: 'Not remote, on-site' }, 'onsite'],
    [{ description: 'You will be 5 days a week in the office.' }, 'onsite'],
    [{ description: 'Expect five days per week in the office.' }, 'onsite'],
    [{ description: 'Three days a week in the office.' }, 'hybrid'],
    [{ description: 'This is not a fully remote role.' }, 'unknown'],
    [{ description: 'This role is not 100% remote.' }, 'unknown'],
    [{ description: 'We do not offer hybrid work.' }, 'unknown'],
    [{ title: 'Remote Sensing Scientist' }, 'unknown'],
    [{ title: 'Remote Control Systems Engineer' }, 'unknown'],
    [{ title: 'Home-Based Care Aide' }, 'unknown'],
    [{ title: 'Hybrid Cloud Architect' }, 'unknown'],
    [{ title: 'Hybrid Vehicle Technician' }, 'unknown'],
    [{ title: 'Remote Sensing Scientist (Remote)' }, 'remote'],
    [{ title: 'Hybrid Cloud Architect', location: 'Hybrid - Austin, TX' }, 'hybrid'],
  ])('%j is %s', (signals, expected) => {
    expect(classifyWorkplace(signals)).toBe(expected);
  });
});

describe('classifyInternship', () => {
  it.each([
    'REI Co-op Sales Specialist',
    'Food Co-op Cashier',
    'Co-op City Property Manager',
    'Manager, Internship Program',
    'Recruiter, Interns & New Grads',
    'Mentor for Interns',
    'Intern Housing Supervisor',
    'Director, Co-op Education',
    'Apprenticeship Levy Manager',
    'Senior Engineer (ex-interns welcome)',
  ])('%j is not an internship', (title) => {
    expect(classifyInternship({ title }).isInternship).toBe(false);
  });

  it.each([
    'Software Engineering Co-op',
    'Co-op, Mechanical Engineering',
    'Co-op Student - Finance',
    'Engineering Co-op (Fall 2027)',
    'Product Manager Intern',
    'Product Manager, Intern',
    'Intern, Product Management',
    'Project Manager Intern - Summer 2027',
  ])('%j is an internship', (title) => {
    expect(classifyInternship({ title }).isInternship).toBe(true);
  });
});

describe('normalizeCompanyName', () => {
  it('only removes legal forms from the end', () => {
    expect(normalizeCompanyName('SA Health')).not.toBe(normalizeCompanyName('Health Group'));
    expect(normalizeCompanyName('AG Insurance')).not.toBe(
      normalizeCompanyName('Insurance Corporation'),
    );
    expect(normalizeCompanyName('Acme, Inc.')).toBe(normalizeCompanyName('ACME'));
  });
});

describe('dedupe description guard', () => {
  it('keeps two roles apart when they share only the company blurb', () => {
    const blurb =
      'Acme builds logistics software used by thousands of carriers across the continent. We are a friendly, distributed company with generous leave, a learning budget and regular offsites. ';
    const a = listing({
      title: 'Engineer',
      url: 'https://x.test/1',
      descriptionText:
        blurb +
        'In this role you will write firmware for handheld scanners, debug radio drivers, profile battery consumption and work closely with hardware suppliers on board bring-up and certification testing.',
    });
    const b = listing({
      title: 'Engineer',
      url: 'https://x.test/2',
      descriptionText:
        blurb +
        'In this role you will design billing pipelines, reconcile ledgers nightly, model revenue recognition schedules and partner with finance analysts on audits, forecasting and tax reporting obligations.',
    });
    expect(areDuplicates(a, b)).toBe(false);
  });
});

describe('detectSource', () => {
  it('does not mistake generic records for vendor formats', () => {
    expect(
      detectSource([
        { title: 'x', company: 'c', descriptionHtml: '<p>x</p>', url: 'https://a.test/1' },
      ]),
    ).toBe('generic');
    expect(detectSource([{ title: 'x', publishedAt: '2026-01-01' }])).toBe('generic');
    expect(detectSource([{ text: 'x', categories: ['a'] }])).toBe('generic');
  });

  it('keeps the fields of a generic record that has descriptionHtml', () => {
    const result = processBatch(
      {
        payload: [
          {
            title: 'Engineer',
            company: 'Acme',
            descriptionHtml: '<p>Hello</p>',
            url: 'https://a.test/1',
          },
        ],
      },
      { now: NOW },
    );
    expect(result.listings[0]).toMatchObject({ company: 'Acme', url: 'https://a.test/1' });
  });
});

describe('toCsv formula guard', () => {
  it.each([' =1+1', '\n=1+1', '\u200b=1+1', '\t@SUM(A1)', '  +cmd'])('neutralizes %j', (value) => {
    const csv = toCsv([{ ...listing(), title: value }], { columns: ['title'], header: false });
    expect(csv.replace(/^"/, '').startsWith("'")).toBe(true);
  });
});

describe('normalizeUrl', () => {
  it('accepts a bare host with a port', () => {
    expect(normalizeUrl('example.com:8080/jobs')).toBe('https://example.com:8080/jobs');
  });

  it('keeps routing fragments and drops the rest', () => {
    expect(normalizeUrl('https://acme.test/careers#/job/1')).toBe(
      'https://acme.test/careers#/job/1',
    );
    expect(normalizeUrl('https://acme.test/careers#!/job/2')).toBe(
      'https://acme.test/careers#!/job/2',
    );
    expect(normalizeUrl('https://acme.test/careers#apply')).toBe('https://acme.test/careers');
  });
});

describe('isOpenJobsError', () => {
  it('recognizes an error created by another copy of the package', () => {
    const foreign = Object.assign(new Error('x'), { code: 'INVALID_INPUT', toJSON: () => ({}) });
    foreign.name = 'InputError';
    expect(isOpenJobsError(foreign)).toBe(true);
    expect(isOpenJobsError(new Error('x'))).toBe(false);
    expect(isOpenJobsError({ code: 'x', name: 'InputError' })).toBe(false);
  });
});

describe('second-pass findings', () => {
  it('leaves the period empty for pay cycles it cannot express', () => {
    expect(parseSalary('$3000 bi-weekly')).toMatchObject({ min: 3000, period: null });
    expect(parseSalary('$5,000 semi-monthly')).toMatchObject({ min: 5000, period: null });
    expect(parseSalary('$2,500 biweekly')).toMatchObject({ period: null });
  });

  it('keeps a wide range when both ends are clearly money', () => {
    expect(parseSalary('$50,000 - $700,000')).toMatchObject({ min: 50000, max: 700000 });
    expect(parseSalary('$15 - $200 per hour')).toMatchObject({ min: 15, max: 200 });
    expect(parseSalary('Grade 7 - $45,000')).toMatchObject({ min: 45000, max: 45000 });
  });

  it('reads a range in text whose currency code follows it', () => {
    expect(findSalaryInText('The salary is 50,000 - 60,000 GBP per year.')).toMatchObject({
      min: 50000,
      max: 60000,
      currency: 'GBP',
      period: 'year',
    });
  });

  it('prefixes cells that start with a tab or carriage return', () => {
    for (const value of ['\tplain', '\rplain']) {
      const csv = toCsv([{ ...listing(), title: value }], { columns: ['title'], header: false });
      expect(csv.replace(/^"/, '').startsWith("'")).toBe(true);
    }
  });

  it('does not let a source label turn a recruiter into an intern', () => {
    expect(
      classifyInternship({ title: 'University Recruiter', employmentHint: 'Intern' }).isInternship,
    ).toBe(false);
    expect(
      classifyInternship({ title: 'Software Engineer', employmentHint: 'Intern' }).isInternship,
    ).toBe(true);
  });
});
