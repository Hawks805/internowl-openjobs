import { describe, expect, it } from 'vitest';
import {
  assertValidListing,
  findMissingFields,
  validateListing,
  ValidationError,
} from '../src/index.js';
import type { JobListing } from '../src/index.js';
import { listing, NOW } from './helpers.js';

const DESCRIPTION =
  'Design, build and maintain services used by thousands of customers every day, working with a small team that values clear writing.';

function complete(overrides: Partial<JobListing> = {}): JobListing {
  return {
    ...listing({
      descriptionText: DESCRIPTION,
      postedAt: '2026-12-01',
      salary: '$100,000 - $120,000 per year',
    }),
    ...overrides,
  };
}

function codes(target: JobListing, options = {}): string[] {
  return validateListing(target, { now: NOW, ...options }).issues.map((issue) => issue.code);
}

describe('validateListing', () => {
  it('passes a complete listing with no issues', () => {
    expect(validateListing(complete(), { now: NOW })).toEqual({ valid: true, issues: [] });
  });

  it('requires a title and a URL by default', () => {
    const result = validateListing(complete({ title: '', url: null }), { now: NOW });
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual([
      {
        field: 'title',
        code: 'missing_title',
        severity: 'error',
        message: 'Required field "title" is missing',
      },
      {
        field: 'url',
        code: 'missing_url',
        severity: 'error',
        message: 'Required field "url" is missing',
      },
    ]);
  });

  it('warns about missing recommended fields without failing', () => {
    const result = validateListing(
      complete({ company: null, locations: [], descriptionText: null, postedAt: null }),
      { now: NOW },
    );
    expect(result.valid).toBe(true);
    expect(result.issues.map((issue) => [issue.code, issue.severity])).toEqual([
      ['missing_company', 'warning'],
      ['missing_locations', 'warning'],
      ['missing_descriptionText', 'warning'],
      ['missing_postedAt', 'warning'],
    ]);
  });

  it('lets callers choose which fields are required', () => {
    expect(codes(complete({ salary: null }), { requiredFields: ['title', 'salary'] })).toEqual([
      'missing_salary',
    ]);
    expect(codes(complete({ url: null }), { requiredFields: ['title'] })).toEqual([]);
    expect(
      codes(complete({ company: null }), {
        requiredFields: ['company'],
        recommendedFields: ['company'],
      }),
    ).toEqual(['missing_company']);
    expect(
      codes(complete({ employmentType: 'unknown' }), { recommendedFields: ['employmentType'] }),
    ).toEqual(['missing_employmentType']);
  });

  it('flags unusable URLs', () => {
    expect(codes(complete({ url: 'javascript:alert(1)', applyUrl: 'not a url' }))).toEqual([
      'invalid_url',
      'invalid_applyUrl',
    ]);
  });

  it('flags titles that are too long or contain no text', () => {
    expect(codes(complete({ title: 'A'.repeat(151) }))).toEqual(['title_too_long']);
    expect(codes(complete({ title: '---' }))).toEqual(['title_not_text']);
    expect(codes(complete({ title: '经理' }))).toEqual([]);
  });

  it('flags short descriptions and leftover markup', () => {
    expect(codes(complete({ descriptionText: 'Too short.' }))).toEqual(['description_too_short']);
    expect(codes(complete({ descriptionText: `${DESCRIPTION} <b>bold</b>` }))).toEqual([
      'description_contains_html',
    ]);
    expect(codes(complete({ descriptionText: 'Too short.' }), { minDescriptionLength: 5 })).toEqual(
      [],
    );
  });

  it('flags contradictory and implausible dates', () => {
    expect(codes(complete({ postedAt: '2027-06-01T00:00:00.000Z' }))).toEqual(['posted_in_future']);
    expect(codes(complete({ postedAt: '2026-12-31T00:00:00.000Z' }))).toEqual([]);
    expect(codes(complete({ expiresAt: '2026-11-01T00:00:00.000Z' }))).toEqual([
      'expires_before_posted',
      'expired',
    ]);
    expect(codes(complete({ postedAt: 'yesterday' }))).toEqual(['invalid_postedAt']);
  });

  it('flags expired listings unless told not to', () => {
    const expired = complete({ expiresAt: '2026-12-15T00:00:00.000Z' });
    expect(codes(expired)).toEqual(['expired']);
    expect(codes(expired, { flagExpired: false })).toEqual([]);
    expect(validateListing(expired, { now: NOW }).valid).toBe(true);
  });

  it('flags salary problems', () => {
    const salary = { min: 100000, max: 120000, currency: 'USD', period: 'year' } as const;
    expect(codes(complete({ salary: { ...salary, min: 130000 } }))).toEqual([
      'salary_min_above_max',
    ]);
    expect(codes(complete({ salary: { ...salary, min: -5 } }))).toEqual(['salary_negative']);
    expect(codes(complete({ salary: { ...salary, currency: null } }))).toEqual([
      'salary_no_currency',
    ]);
    expect(codes(complete({ salary: { ...salary, period: null } }))).toEqual(['salary_no_period']);
    expect(codes(complete({ salary: { ...salary, min: null, max: null } }))).toEqual([
      'salary_empty',
    ]);
    expect(codes(complete({ salary: { ...salary, min: 2, max: 3 } }))).toEqual([
      'salary_implausible',
    ]);
    expect(codes(complete({ salary: { ...salary, max: 50_000_000 } }))).toEqual([
      'salary_implausible',
      'salary_range_too_wide',
    ]);
    expect(
      codes(complete({ salary: { min: 5000, max: 9000, currency: 'USD', period: 'hour' } })),
    ).toEqual(['salary_implausible']);
    expect(codes(complete({ salary: { ...salary, min: 10000, max: 120000 } }))).toEqual([
      'salary_range_too_wide',
    ]);
  });

  it('flags an internship whose employment type disagrees', () => {
    expect(codes(complete({ isInternship: true, employmentType: 'full_time' }))).toEqual([
      'internship_type_mismatch',
    ]);
  });
});

describe('assertValidListing', () => {
  it('returns quietly for valid listings and throws a structured error otherwise', () => {
    expect(() => assertValidListing(complete(), { now: NOW })).not.toThrow();
    try {
      assertValidListing(complete({ title: '' }), { now: NOW });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      const validation = error as ValidationError;
      expect(validation.code).toBe('VALIDATION_FAILED');
      expect(validation.message).toContain('missing_title');
      expect(validation.details.issues).toHaveLength(1);
    }
  });
});

describe('findMissingFields', () => {
  it('lists every empty field', () => {
    const sparse = listing({ title: 'Analyst', company: undefined, locations: [], url: undefined });
    expect(findMissingFields(sparse)).toEqual([
      'company',
      'locations',
      'descriptionText',
      'url',
      'applyUrl',
      'postedAt',
      'expiresAt',
      'salary',
      'employmentType',
      'workplaceType',
      'department',
      'sourceId',
    ]);
  });

  it('checks only the requested fields', () => {
    expect(findMissingFields(complete(), ['title', 'salary', 'applyUrl'])).toEqual(['applyUrl']);
    expect(findMissingFields(complete({ title: '   ' }), ['title'])).toEqual(['title']);
  });
});
