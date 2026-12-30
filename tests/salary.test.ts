import { describe, expect, it } from 'vitest';
import {
  annualizeSalary,
  detectCurrency,
  findSalaryInText,
  inferPeriod,
  normalizeCurrencyCode,
  normalizePeriod,
  normalizeSalary,
  parseSalary,
} from '../src/index.js';

/** [input, min, max, currency, period] */
const CASES: Array<[string, number | null, number | null, string | null, string | null]> = [
  ['$50,000 - $70,000', 50000, 70000, 'USD', 'year'],
  ['$50,000 – $70,000 per year', 50000, 70000, 'USD', 'year'],
  ['$50k-$70k', 50000, 70000, 'USD', 'year'],
  ['50-70k USD', 50000, 70000, 'USD', 'year'],
  ['$120K to $150K annually', 120000, 150000, 'USD', 'year'],
  ['USD 85,000.00 - 95,000.00 a year', 85000, 95000, 'USD', 'year'],
  ['$25/hr', 25, 25, 'USD', 'hour'],
  ['$18.50 - $22.75 per hour', 18.5, 22.75, 'USD', 'hour'],
  ['$20-25/hour', 20, 25, 'USD', 'hour'],
  ['$45 an hour', 45, 45, 'USD', 'hour'],
  ['$4,500 per month', 4500, 4500, 'USD', 'month'],
  ['$1,200/week', 1200, 1200, 'USD', 'week'],
  ['$350 per day', 350, 350, 'USD', 'day'],
  ['€45.000 - €55.000 pro Jahr', 45000, 55000, 'EUR', 'year'],
  ['45 000 € - 55 000 € par an', 45000, 55000, 'EUR', 'year'],
  ['£32,000 p.a.', 32000, 32000, 'GBP', 'year'],
  ['£15.20 ph', 15.2, 15.2, 'GBP', 'hour'],
  ['CA$70,000 - CA$90,000', 70000, 90000, 'CAD', 'year'],
  ['C$30/hr', 30, 30, 'CAD', 'hour'],
  ['A$110k–A$130k + super', 110000, 130000, 'AUD', 'year'],
  ['₹12,00,000 per annum', 1200000, 1200000, 'INR', 'year'],
  ['¥6,000,000 – ¥8,000,000', 6000000, 8000000, 'JPY', 'year'],
  ['CHF 95’000 – 110’000', 95000, 110000, 'CHF', 'year'],
  ['Up to $80,000', null, 80000, 'USD', 'year'],
  ['From £28,000 per year', 28000, null, 'GBP', 'year'],
  ['$65,000+', 65000, null, 'USD', 'year'],
  ['Starting at $19/hr', 19, null, 'USD', 'hour'],
  ['$1.2M - $1.5M', 1200000, 1500000, 'USD', 'year'],
  ['70000 - 50000 USD', 50000, 70000, 'USD', 'year'],
  ['$60,000 per year plus 401(k) match', 60000, 60000, 'USD', 'year'],
  ['$30/hr, 20 hours per week', 30, 30, 'USD', 'hour'],
  ['$90,000 base + 10% bonus', 90000, 90000, 'USD', 'year'],
];

describe('parseSalary', () => {
  it.each(CASES)('parses %s', (input, min, max, currency, period) => {
    const salary = parseSalary(input);
    expect(salary).not.toBeNull();
    expect({
      min: salary!.min,
      max: salary!.max,
      currency: salary!.currency,
      period: salary!.period,
    }).toEqual({
      min,
      max,
      currency,
      period,
    });
    expect(salary!.raw).toBe(input);
  });

  it('reads Indian digit grouping as written', () => {
    // 12,00,000 uses lakh grouping; the digits are what matter.
    expect(parseSalary('₹12,00,000 per annum')?.min).toBe(1200000);
  });

  it.each([
    [''],
    ['   '],
    ['Competitive'],
    ['DOE'],
    ['Negotiable, plus benefits'],
    ['401(k) and 10% bonus'],
  ])('returns null for %j', (input) => {
    expect(parseSalary(input)).toBeNull();
  });

  it('returns null for non-strings', () => {
    for (const value of [null, undefined, 50000, {}, []]) expect(parseSalary(value)).toBeNull();
  });

  it('leaves the period empty for mid-sized amounts with no period word', () => {
    expect(parseSalary('$4,000')?.period).toBeNull();
  });

  it('does not infer a period when told not to', () => {
    expect(parseSalary('$50,000 - $70,000', { inferPeriod: false })?.period).toBeNull();
  });

  it('lets the caller decide what a bare dollar sign means', () => {
    expect(parseSalary('$50,000', { defaultDollarCurrency: 'CAD' })?.currency).toBe('CAD');
    expect(parseSalary('$50,000', { defaultDollarCurrency: null })?.currency).toBeNull();
  });

  it('returns no currency when none is stated', () => {
    expect(parseSalary('50,000 - 60,000 per year')?.currency).toBeNull();
  });
});

describe('normalizeSalary', () => {
  it('converts minor units and maps period names', () => {
    expect(
      normalizeSalary({
        min: 13500000,
        max: 17000000,
        currency: 'usd',
        period: 'Annual Base Salary',
        minorUnits: true,
      }),
    ).toEqual({ min: 135000, max: 170000, currency: 'USD', period: 'year' });
  });

  it('accepts numeric strings and swaps reversed bounds', () => {
    expect(
      normalizeSalary({ min: '90,000', max: '70000', currency: 'EUR', period: 'YEAR' }),
    ).toEqual({
      min: 70000,
      max: 90000,
      currency: 'EUR',
      period: 'year',
    });
  });

  it('keeps one-sided ranges', () => {
    expect(normalizeSalary({ min: 30, period: 'per-hour-wage' })).toEqual({
      min: 30,
      max: null,
      currency: null,
      period: 'hour',
    });
  });

  it('returns null when there is no amount', () => {
    expect(normalizeSalary(null)).toBeNull();
    expect(normalizeSalary(undefined)).toBeNull();
    expect(normalizeSalary({})).toBeNull();
    expect(normalizeSalary({ min: 0, max: 0, currency: 'USD' })).toBeNull();
    expect(normalizeSalary({ min: null, max: null })).toBeNull();
    expect(normalizeSalary({ min: 'abc', max: -5 })).toBeNull();
  });
});

describe('normalizePeriod', () => {
  it.each([
    ['YEAR', 'year'],
    ['per-year-salary', 'year'],
    ['1 YEAR', 'year'],
    ['annually', 'year'],
    ['per annum', 'year'],
    ['HOUR', 'hour'],
    ['per-hour-wage', 'hour'],
    ['1 HOUR', 'hour'],
    ['hourly', 'hour'],
    ['MONTH', 'month'],
    ['per-month-salary', 'month'],
    ['WEEK', 'week'],
    ['2 WEEK', 'week'],
    ['DAY', 'day'],
    ['daily', 'day'],
  ])('maps %s to %s', (input, expected) => {
    expect(normalizePeriod(input)).toBe(expected);
  });

  it('returns null for unknown values', () => {
    expect(normalizePeriod('NONE')).toBeNull();
    expect(normalizePeriod('one-time')).toBeNull();
    expect(normalizePeriod(undefined)).toBeNull();
    expect(normalizePeriod(12)).toBeNull();
  });
});

describe('inferPeriod', () => {
  it('guesses only at the extremes', () => {
    expect(inferPeriod(25)).toBe('hour');
    expect(inferPeriod(500)).toBe('hour');
    expect(inferPeriod(4000)).toBeNull();
    expect(inferPeriod(85000)).toBe('year');
    expect(inferPeriod(0)).toBeNull();
  });
});

describe('detectCurrency', () => {
  it.each([
    ['$50', 'USD'],
    ['US$50', 'USD'],
    ['50 USD', 'USD'],
    ['€50', 'EUR'],
    ['50 EUR', 'EUR'],
    ['£50', 'GBP'],
    ['GBP 50', 'GBP'],
    ['C$50', 'CAD'],
    ['CA$50', 'CAD'],
    ['CAD $50', 'CAD'],
    ['A$50', 'AUD'],
    ['AU$50', 'AUD'],
    ['NZ$50', 'NZD'],
    ['HK$50', 'HKD'],
    ['S$50', 'SGD'],
    ['R$50', 'BRL'],
    ['MX$50', 'MXN'],
    ['₹50', 'INR'],
    ['¥5000', 'JPY'],
    ['RMB 5000', 'CNY'],
    ['₩5000', 'KRW'],
    ['₪50', 'ILS'],
    ['50 zł', 'PLN'],
    ['CHF 50', 'CHF'],
    ['50 SEK', 'SEK'],
  ])('reads %s as %s', (input, expected) => {
    expect(detectCurrency(input)).toBe(expected);
  });

  it('prefers an explicit code over a symbol', () => {
    expect(detectCurrency('$50,000 CAD')).toBe('CAD');
  });

  it('does not mistake ordinary words for currency codes', () => {
    expect(detectCurrency('Pay per hour, try us')).toBeNull();
    expect(detectCurrency('competitive')).toBeNull();
    expect(detectCurrency('')).toBeNull();
    expect(detectCurrency(null)).toBeNull();
  });
});

describe('normalizeCurrencyCode', () => {
  it('uppercases codes and falls back to symbol detection', () => {
    expect(normalizeCurrencyCode('usd')).toBe('USD');
    expect(normalizeCurrencyCode(' eur ')).toBe('EUR');
    expect(normalizeCurrencyCode('€')).toBe('EUR');
    expect(normalizeCurrencyCode('dollars')).toBeNull();
    expect(normalizeCurrencyCode(null)).toBeNull();
  });
});

describe('findSalaryInText', () => {
  it('finds a marked range in a description', () => {
    const text =
      'We are hiring. The base salary range for this role is $120,000 - $150,000. Apply today.';
    expect(findSalaryInText(text)).toMatchObject({
      min: 120000,
      max: 150000,
      currency: 'USD',
      period: 'year',
    });
  });

  it('finds an hourly rate', () => {
    expect(
      findSalaryInText('Interns are paid $28 per hour and receive housing support.'),
    ).toMatchObject({
      min: 28,
      max: 28,
      period: 'hour',
    });
  });

  it('finds ranges written with a trailing code', () => {
    expect(findSalaryInText('Compensation: 90,000 EUR to 110,000 EUR per year.')).toMatchObject({
      min: 90000,
      max: 110000,
      currency: 'EUR',
    });
  });

  it.each([
    ['We raised $5M to $8M in funding last year.'],
    ['Our platform processes $2 billion annually for 500 customers.'],
    ['You will receive a $500 signing gift.'],
    ['Join a team of 50 - 70 engineers.'],
    ['Requires 3-5 years of experience and a 401(k) is offered.'],
    ['Customers save $10 to $20 on every order.'],
    [''],
  ])('ignores %j', (text) => {
    expect(findSalaryInText(text)).toBeNull();
  });

  it('returns null for non-strings', () => {
    expect(findSalaryInText(undefined)).toBeNull();
  });
});

describe('annualizeSalary', () => {
  it('scales by period', () => {
    expect(annualizeSalary({ min: 25, max: 30, currency: 'USD', period: 'hour' })).toEqual({
      min: 52000,
      max: 62400,
    });
    expect(annualizeSalary({ min: 5000, max: null, currency: 'USD', period: 'month' })).toEqual({
      min: 60000,
      max: null,
    });
    expect(annualizeSalary({ min: 80000, max: 90000, currency: 'USD', period: 'year' })).toEqual({
      min: 80000,
      max: 90000,
    });
    expect(annualizeSalary({ min: 1000, max: 1000, currency: 'USD', period: 'week' })).toEqual({
      min: 52000,
      max: 52000,
    });
    expect(annualizeSalary({ min: 200, max: 200, currency: 'USD', period: 'day' })).toEqual({
      min: 52000,
      max: 52000,
    });
  });

  it('honours custom working hours', () => {
    expect(
      annualizeSalary(
        { min: 20, max: 20, currency: 'USD', period: 'hour' },
        { hoursPerWeek: 20, weeksPerYear: 12 },
      ),
    ).toEqual({
      min: 4800,
      max: 4800,
    });
  });

  it('returns null without a period', () => {
    expect(annualizeSalary({ min: 4000, max: 4000, currency: 'USD', period: null })).toBeNull();
  });
});
