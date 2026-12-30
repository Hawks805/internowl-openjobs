import { describe, expect, it } from 'vitest';
import { toIsoDate, toIsoDay } from '../src/index.js';

describe('toIsoDate', () => {
  it.each([
    ['2026-03-04', '2026-03-04T00:00:00.000Z'],
    ['2026-03-04T10:30:00Z', '2026-03-04T10:30:00.000Z'],
    ['2026-03-04T10:30:00-05:00', '2026-03-04T15:30:00.000Z'],
    ['2026-03-04T10:30:00+0530', '2026-03-04T05:00:00.000Z'],
    ['2026-03-04 10:30', '2026-03-04T10:30:00.000Z'],
    ['2026-03-04T10:30:15.250Z', '2026-03-04T10:30:15.250Z'],
    ['2024-03-04T14:29:08.532+00:00', '2024-03-04T14:29:08.532Z'],
    ['March 4, 2026', '2026-03-04T00:00:00.000Z'],
    ['Mar 4 2026', '2026-03-04T00:00:00.000Z'],
    ['Sept. 9, 2026', '2026-09-09T00:00:00.000Z'],
    ['4 March 2026', '2026-03-04T00:00:00.000Z'],
    ['4th of March 2026', '2026-03-04T00:00:00.000Z'],
    ['03/04/2026', '2026-03-04T00:00:00.000Z'],
    ['3/4/26', '2026-03-04T00:00:00.000Z'],
    ['25/12/2026', '2026-12-25T00:00:00.000Z'],
    ['04.03.2026', '2026-03-04T00:00:00.000Z'],
    ['Wed, 04 Mar 2026 10:30:00 GMT', '2026-03-04T10:30:00.000Z'],
    ['  2026-03-04  ', '2026-03-04T00:00:00.000Z'],
  ])('parses %s', (input, expected) => {
    expect(toIsoDate(input)).toBe(expected);
  });

  it('reads slash dates day-first when asked', () => {
    expect(toIsoDate('03/04/2026', { dayFirst: true })).toBe('2026-04-03T00:00:00.000Z');
  });

  it('reads epoch seconds and milliseconds, as numbers or digit strings', () => {
    expect(toIsoDate(1793620800)).toBe('2026-11-02T12:00:00.000Z');
    expect(toIsoDate(1793620800000)).toBe('2026-11-02T12:00:00.000Z');
    expect(toIsoDate('1793620800')).toBe('2026-11-02T12:00:00.000Z');
    expect(toIsoDate('1793620800000')).toBe('2026-11-02T12:00:00.000Z');
  });

  it('accepts Date objects', () => {
    expect(toIsoDate(new Date('2026-03-04T00:00:00Z'))).toBe('2026-03-04T00:00:00.000Z');
    expect(toIsoDate(new Date('nonsense'))).toBeNull();
  });

  it.each([
    ['2026-02-30'],
    ['2026-13-01'],
    ['2025-02-29'],
    ['31/04/2026'],
    ['not a date'],
    ['tomorrow'],
    [''],
    ['   '],
    ['1850-01-01'],
    ['9999-01-01'],
    ['12345'],
  ])('rejects %s', (input) => {
    expect(toIsoDate(input)).toBeNull();
  });

  it('accepts leap days in leap years', () => {
    expect(toIsoDate('2028-02-29')).toBe('2028-02-29T00:00:00.000Z');
  });

  it('rejects values of the wrong type', () => {
    for (const value of [null, undefined, true, {}, [], Number.NaN, -5, 0, Infinity]) {
      expect(toIsoDate(value)).toBeNull();
    }
  });

  it('does not guess a time zone for zone-less prose dates with a time', () => {
    expect(toIsoDate('March 4, 2026 10:30 AM')).toBeNull();
  });
});

describe('toIsoDay', () => {
  it('returns the calendar day', () => {
    expect(toIsoDay('2026-03-04T23:59:00Z')).toBe('2026-03-04');
    expect(toIsoDay('garbage')).toBeNull();
  });
});
