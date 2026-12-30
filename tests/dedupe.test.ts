import { describe, expect, it } from 'vitest';
import {
  areDuplicates,
  computeFingerprint,
  dedupeListings,
  normalizeCompanyName,
  normalizeTitle,
} from '../src/index.js';
import { listing } from './helpers.js';

const LONG_A =
  'Build and operate the payments ledger. You will design double-entry accounting services, reconcile settlement files from card networks, and own on-call for the ledger database cluster alongside four other engineers.';
const LONG_B =
  'Create delightful mobile experiences. You will prototype animations in Swift, collaborate with designers on accessibility, ship weekly releases to the App Store, and mentor two junior iOS developers on the consumer team.';

describe('normalizeCompanyName', () => {
  it.each([
    ['Acme Robotics, Inc.', 'acme robotics'],
    ['ACME ROBOTICS', 'acme robotics'],
    ['Acme Robotics LLC', 'acme robotics'],
    ['Müller & Söhne GmbH', 'muller and sohne'],
    ['Group Inc', 'group'],
    ['Acme Holdings Pty Ltd', 'acme'],
    ['SA Health', 'sa health'],
    ['Health Group', 'health'],
    ['AG Insurance', 'ag insurance'],
    ['', ''],
  ])('folds %j to %j', (input, expected) => {
    expect(normalizeCompanyName(input)).toBe(expected);
  });

  it('handles null', () => {
    expect(normalizeCompanyName(null)).toBe('');
  });
});

describe('normalizeTitle', () => {
  it('expands abbreviations and drops punctuation', () => {
    expect(normalizeTitle('Sr. Software Engineer')).toBe('senior software engineer');
    expect(normalizeTitle('Jr Dev - Platform')).toBe('junior developer platform');
    expect(normalizeTitle('Software Engineering Internship')).toBe('software engineering intern');
    expect(normalizeTitle('C++ / C# Engineer')).toBe('c++ c# engineer');
    expect(normalizeTitle(null)).toBe('');
  });
});

describe('computeFingerprint', () => {
  it('is stable across formatting differences', () => {
    const a = listing({
      title: 'Sr. Software Engineer',
      company: 'Acme, Inc.',
      locations: ['Austin, TX'],
    });
    const b = listing({
      title: 'senior software engineer',
      company: 'ACME',
      locations: ['Austin, Texas, United States'],
    });
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.fingerprint).toMatch(/^[0-9a-f]{14}$/);
  });

  it('differs by company, title and location', () => {
    const base = listing();
    expect(listing({ company: 'Other' }).fingerprint).not.toBe(base.fingerprint);
    expect(listing({ title: 'Data Engineer' }).fingerprint).not.toBe(base.fingerprint);
    expect(listing({ locations: ['Denver, CO'] }).fingerprint).not.toBe(base.fingerprint);
    expect(computeFingerprint(base)).toBe(base.fingerprint);
  });
});

describe('dedupeListings', () => {
  it('returns everything when nothing repeats', () => {
    const listings = [
      listing({ title: 'A', url: 'https://x.test/1' }),
      listing({ title: 'B', url: 'https://x.test/2' }),
    ];
    expect(dedupeListings(listings)).toEqual({ unique: listings, groups: [], removed: 0 });
  });

  it('handles empty input', () => {
    expect(dedupeListings([])).toEqual({ unique: [], groups: [], removed: 0 });
  });

  it('links listings that share a source id', () => {
    const a = listing({ sourceId: '77', title: 'Platform Engineer', url: 'https://x.test/a' });
    const b = listing({ sourceId: '77', title: 'Platform Engineer', url: 'https://x.test/b' });
    const result = dedupeListings([a, b]);
    expect(result.removed).toBe(1);
    expect(result.groups[0]!.reasons).toContain('same-source-id');
  });

  it('links a retitled posting when the id and the URL both still match', () => {
    const a = listing({ sourceId: '77', title: 'Old Title', url: 'https://x.test/a' });
    const b = listing({ sourceId: '77', title: 'New Title', url: 'https://x.test/a' });
    const result = dedupeListings([a, b]);
    expect(result.removed).toBe(1);
    expect(result.groups[0]!.reasons.sort()).toEqual(['same-source-id', 'same-url']);
  });

  it('does not link different jobs that reuse an id', () => {
    // Two feeds that both number their jobs from 1.
    const alpha = [
      listing({ sourceId: '1', title: 'Nurse', company: 'Alpha Health', url: 'https://a.test/1' }),
      listing({ sourceId: '2', title: 'Chef', company: 'Alpha Health', url: 'https://a.test/2' }),
    ];
    const beta = [
      listing({ sourceId: '1', title: 'Welder', company: 'Beta Steel', url: 'https://b.test/1' }),
      listing({ sourceId: '2', title: 'Driver', company: 'Beta Steel', url: 'https://b.test/2' }),
    ];
    expect(dedupeListings([...alpha, ...beta]).removed).toBe(0);
    // The same holds when neither feed names a company.
    const bare = [...alpha, ...beta].map((item) => ({ ...item, company: null }));
    expect(dedupeListings(bare).removed).toBe(0);
  });

  it('does not link different jobs that share a careers-page URL', () => {
    const a = listing({ title: 'Nurse', url: 'https://x.test/careers' });
    const b = listing({ title: 'Chef', url: 'https://x.test/careers' });
    expect(dedupeListings([a, b]).removed).toBe(0);
    const c = listing({ title: 'Nurse', url: 'https://x.test/careers#/job/1' });
    const d = listing({ title: 'Chef', url: 'https://x.test/careers#/job/2' });
    expect(c.url).not.toBe(d.url);
    expect(dedupeListings([c, d]).removed).toBe(0);
  });

  it('does not link listings that have no company on title and place alone', () => {
    const a = listing({ company: null, url: 'https://one.test/1' });
    const b = listing({ company: null, url: 'https://two.test/9' });
    expect(dedupeListings([a, b]).removed).toBe(0);
  });

  it('keeps separately numbered postings apart unless their descriptions agree', () => {
    const text =
      'You will design, build and operate the services that move parcels through our depots every night of the week.';
    const a = listing({ sourceId: '1', url: 'https://x.test/1' });
    const b = listing({ sourceId: '2', url: 'https://x.test/2' });
    expect(dedupeListings([a, b]).removed).toBe(0);
    const c = listing({ sourceId: '1', url: 'https://x.test/1', descriptionText: text });
    const d = listing({ sourceId: '2', url: 'https://x.test/2', descriptionText: text });
    expect(dedupeListings([c, d]).removed).toBe(1);
  });

  it('does not link the same id from different sources', () => {
    const a = listing({ source: 'lever', sourceId: '77', title: 'A', url: 'https://x.test/a' });
    const b = listing({ source: 'ashby', sourceId: '77', title: 'B', url: 'https://x.test/b' });
    expect(dedupeListings([a, b]).removed).toBe(0);
  });

  it('links listings whose URLs differ only by tracking parameters', () => {
    const a = listing({ title: 'A', company: 'One', url: 'https://x.test/jobs/5?utm_source=li' });
    const b = listing({ title: 'A', company: 'Two', url: 'https://X.test/jobs/5/#apply' });
    const result = dedupeListings([a, b]);
    expect(result.removed).toBe(1);
    expect(result.groups[0]!.reasons).toEqual(['same-url']);
  });

  it('links the same job posted through two systems', () => {
    const a = listing({
      source: 'greenhouse',
      sourceId: '1',
      title: 'Senior Software Engineer',
      company: 'Acme Inc.',
      url: 'https://boards.greenhouse.io/acme/jobs/1',
    });
    const b = listing({
      source: 'lever',
      sourceId: 'abc',
      title: 'Sr. Software Engineer',
      company: 'Acme',
      url: 'https://jobs.lever.co/acme/abc',
    });
    const result = dedupeListings([a, b]);
    expect(result.removed).toBe(1);
    expect(result.groups[0]!.reasons).toEqual(['same-fingerprint']);
  });

  it('links near-identical titles at the same company and place', () => {
    const a = listing({ title: 'Software Engineer, Backend Platform', url: 'https://x.test/1' });
    const b = listing({
      title: 'Software Engineer - Backend Platform Team',
      url: 'https://x.test/2',
    });
    const result = dedupeListings([a, b]);
    expect(result.removed).toBe(1);
    expect(result.groups[0]!.reasons).toEqual(['similar-title']);
    expect(dedupeListings([a, b], { fuzzy: false }).removed).toBe(0);
  });

  it.each([
    ['Software Engineer', 'Senior Software Engineer'],
    ['Software Engineer I', 'Software Engineer II'],
    ['Account Executive, East', 'Account Executive, West'],
    ['Frontend Engineer', 'Backend Engineer'],
    ['Data Analyst', 'Data Scientist'],
    ['Product Manager', 'Product Designer'],
  ])('keeps %j and %j apart', (first, second) => {
    const a = listing({ title: first, url: 'https://x.test/1' });
    const b = listing({ title: second, url: 'https://x.test/2' });
    expect(dedupeListings([a, b]).removed).toBe(0);
  });

  it('keeps the same title apart when the location differs', () => {
    const a = listing({ locations: ['Austin, TX'], url: 'https://x.test/1' });
    const b = listing({ locations: ['Denver, CO'], url: 'https://x.test/2' });
    expect(dedupeListings([a, b]).removed).toBe(0);
  });

  it('keeps the same title apart when the company differs', () => {
    const a = listing({ company: 'Acme', url: 'https://x.test/1' });
    const b = listing({ company: 'Globex', url: 'https://y.test/1' });
    expect(dedupeListings([a, b]).removed).toBe(0);
  });

  it('does not fuzzy-match titles across listings with no company', () => {
    const a = listing({
      company: undefined,
      title: 'Software Engineer, Backend Platform',
      url: 'https://x.test/1',
    });
    const b = listing({
      company: undefined,
      title: 'Software Engineer - Backend Platform Team',
      url: 'https://y.test/2',
    });
    expect(dedupeListings([a, b]).removed).toBe(0);
  });

  it('keeps two openings with the same title apart when their descriptions differ', () => {
    const a = listing({ descriptionText: LONG_A, url: 'https://x.test/1' });
    const b = listing({ descriptionText: LONG_B, url: 'https://x.test/2' });
    expect(dedupeListings([a, b]).removed).toBe(0);
    expect(dedupeListings([a, b], { descriptionThreshold: 0 }).removed).toBe(1);
  });

  it('merges matching titles when the descriptions agree or one is missing', () => {
    const a = listing({ descriptionText: LONG_A, url: 'https://x.test/1' });
    const b = listing({ descriptionText: `${LONG_A} Apply today.`, url: 'https://x.test/2' });
    const c = listing({ url: 'https://x.test/3' });
    expect(dedupeListings([a, b]).removed).toBe(1);
    expect(dedupeListings([a, c]).removed).toBe(1);
  });

  it('never merges an internship with a non-internship of a similar title', () => {
    const a = listing({ title: 'Software Engineer Intern, Platform', url: 'https://x.test/1' });
    const b = listing({ title: 'Software Engineer, Platform', url: 'https://x.test/2' });
    expect(dedupeListings([a, b]).removed).toBe(0);
  });

  it('keeps the most complete copy by default', () => {
    const sparse = listing({ url: 'https://x.test/1' });
    const rich = listing({
      url: 'https://x.test/2',
      salary: '$100,000 - $120,000',
      department: 'Engineering',
      postedAt: '2026-12-01',
    });
    const result = dedupeListings([sparse, rich]);
    expect(result.unique).toEqual([rich]);
    expect(result.groups[0]!.kept).toBe(rich);
    expect(result.groups[0]!.duplicates).toEqual([sparse]);
  });

  it('can keep the first or the newest copy instead', () => {
    const older = listing({ url: 'https://x.test/1', postedAt: '2026-11-01' });
    const newer = listing({
      url: 'https://x.test/2',
      postedAt: '2026-12-01',
      department: 'Engineering',
    });
    expect(dedupeListings([older, newer], { keep: 'first' }).unique).toEqual([older]);
    expect(dedupeListings([older, newer], { keep: 'newest' }).unique).toEqual([newer]);
    expect(dedupeListings([newer, older], { keep: 'newest' }).unique).toEqual([newer]);
  });

  it('collapses chains of duplicates into one group and preserves input order', () => {
    const a = listing({ sourceId: '1', title: 'Alpha', url: 'https://x.test/a' });
    const other = listing({ title: 'Unrelated Role', url: 'https://x.test/z' });
    const b = listing({ sourceId: '1', title: 'Alpha', url: 'https://x.test/b' });
    const c = listing({ sourceId: '9', title: 'Alpha', url: 'https://x.test/b' });
    const result = dedupeListings([a, other, b, c], { keep: 'first' });
    expect(result.unique).toEqual([a, other]);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]!.duplicates).toEqual([b, c]);
    expect(result.groups[0]!.reasons.sort()).toEqual([
      'same-fingerprint',
      'same-source-id',
      'same-url',
    ]);
  });

  it('skips content matching for listings without a title', () => {
    const a = listing({ title: '', url: 'https://x.test/1' });
    const b = listing({ title: '', url: 'https://x.test/2' });
    expect(dedupeListings([a, b]).removed).toBe(0);
  });

  it('matches titles written in other scripts and with accents', () => {
    const a = listing({
      title: 'Développeur Logiciel',
      company: 'Société Générale',
      locations: ['Paris, France'],
      url: 'https://x.test/1',
    });
    const b = listing({
      title: 'DEVELOPPEUR LOGICIEL',
      company: 'Societe Generale',
      locations: ['Paris, France'],
      url: 'https://x.test/2',
    });
    const c = listing({
      title: 'ソフトウェアエンジニア',
      company: '株式会社サンプル',
      locations: ['Tokyo, Japan'],
      url: 'https://x.test/3',
    });
    const d = listing({
      title: 'ソフトウェアエンジニア',
      company: '株式会社サンプル',
      locations: ['Tokyo, Japan'],
      url: 'https://x.test/4',
    });
    const e = listing({
      title: 'データサイエンティスト',
      company: '株式会社サンプル',
      locations: ['Tokyo, Japan'],
      url: 'https://x.test/5',
    });
    expect(dedupeListings([a, b, c, d, e]).removed).toBe(2);
  });

  it('measures up on a labelled set of pairs', () => {
    // [titleA, titleB, same job?] at one company and location.
    const pairs: Array<[string, string, boolean]> = [
      ['Sr. Data Engineer', 'Senior Data Engineer', true],
      ['Software Engineer (Backend)', 'Software Engineer, Backend', true],
      ['Marketing Intern', 'Marketing Internship', true],
      ['Jr. Accountant', 'Junior Accountant', true],
      ['VP of Sales', 'Vice President of Sales', true],
      ['Customer Success Manager', 'Customer Success Mgr', true],
      ['Staff Engineer, Infrastructure', 'Staff Engineer - Infrastructure', true],
      ['Recruiter', 'RECRUITER', true],
      ['Software Engineer', 'Staff Software Engineer', false],
      ['Data Engineer', 'Data Analyst', false],
      ['Sales Manager', 'Sales Associate', false],
      ['Marketing Intern', 'Marketing Manager', false],
      ['Nurse, Day Shift', 'Nurse, Night Shift', false],
      ['iOS Engineer', 'Android Engineer', false],
      ['Accountant I', 'Accountant III', false],
      ['Product Manager, Growth', 'Product Manager, Payments', false],
      ['Product Managers', 'Product Manager', true],
      ['Software Engineer (Remote)', 'Software Engineer', true],
      // A misspelling is not guessed at: one letter also separates real titles.
      ['Sofware Developer, Billing', 'Software Developer, Billing', false],
      ['Sales Trainer', 'Sales Trainee', false],
      ['Employee Relations Manager', 'Employer Relations Manager', false],
      ['Garden Planner', 'Garden Planter', false],
      ['Assistant to the Regional Manager', 'Assistant Regional Manager', false],
      ['Sales Engineering Manager', 'Engineering Sales Manager', false],
      ['Head of Product and Design', 'Head of Product Design', false],
      ['Remote Sensing Engineer', 'Sensing Engineer', false],
      ['X-Ray Technician', 'Ray Technician', false],
      ['Job Coach', 'Coach', false],
      ['US Tax Analyst', 'Tax Analyst', false],
      ['Head of Design', 'Head, Design', true],
      ['Software Engineer [Hybrid]', 'Software Engineer - Remote', true],
      ['Entwickler (m/w/d)', 'Entwickler', true],
      ['Software Engineer, Team 12', 'Software Engineer, Team 13', false],
      [
        'Senior Staff Software Engineer, Machine Learning Platform',
        'Senior Staff Software Engineer, Machine Learning Infrastructure',
        false,
      ],
      ['Registered Nurse, ICU', 'Registered Nurse, NICU', false],
      ['Technical Writer', 'Technical Rider', false],
    ];
    let correct = 0;
    for (const [first, second, same] of pairs) {
      const a = listing({ title: first, url: 'https://x.test/1' });
      const b = listing({ title: second, url: 'https://x.test/2' });
      if (areDuplicates(a, b) === same) correct += 1;
    }
    expect(correct).toBe(pairs.length);
  });
});
