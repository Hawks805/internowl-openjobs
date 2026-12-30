import { describe, expect, it } from 'vitest';
import {
  formatLocation,
  normalizeLocation,
  parseLocation,
  resolveCountry,
  splitLocations,
} from '../src/index.js';

/** [input, city, regionCode, countryCode] */
const CASES: Array<[string, string | null, string | null, string | null]> = [
  ['San Francisco, CA', 'San Francisco', 'CA', 'US'],
  ['San Francisco, California', 'San Francisco', 'CA', 'US'],
  ['San Francisco, CA, USA', 'San Francisco', 'CA', 'US'],
  ['San Francisco, California, United States', 'San Francisco', 'CA', 'US'],
  ['New York, NY 10001', 'New York', 'NY', 'US'],
  ['New York', 'New York', 'NY', 'US'],
  ['NYC', 'New York', 'NY', 'US'],
  ['Washington, DC', 'Washington', 'DC', 'US'],
  ['Washington, D.C.', 'Washington', 'DC', 'US'],
  ['Wilmington, DE', 'Wilmington', 'DE', 'US'],
  ['Portland, OR', 'Portland', 'OR', 'US'],
  ['Toronto, ON', 'Toronto', 'ON', 'CA'],
  ['Toronto, ON, CA', 'Toronto', 'ON', 'CA'],
  ['Toronto, Ontario, Canada', 'Toronto', 'ON', 'CA'],
  ['Vancouver, BC V6B 1A1', 'Vancouver', 'BC', 'CA'],
  ['Montréal, Québec', 'Montréal', 'QC', 'CA'],
  ['London, UK', 'London', null, 'GB'],
  ['London, United Kingdom', 'London', null, 'GB'],
  ['London, England', 'London', null, 'GB'],
  ['Berlin, Germany', 'Berlin', null, 'DE'],
  ['Berlin, Deutschland', 'Berlin', null, 'DE'],
  ['Paris, France', 'Paris', null, 'FR'],
  ['São Paulo, Brazil', 'São Paulo', null, 'BR'],
  ['Bengaluru, Karnataka, India', 'Bengaluru', null, 'IN'],
  ['Tokyo, Japan', 'Tokyo', null, 'JP'],
  ['Singapore', null, null, 'SG'],
  ['United States', null, null, 'US'],
  ['USA', null, null, 'US'],
  ['Texas', null, 'TX', 'US'],
  ['California, United States', null, 'CA', 'US'],
  ['Remote - Austin, TX', 'Austin', 'TX', 'US'],
  ['Austin, TX (Hybrid)', 'Austin', 'TX', 'US'],
  ['Remote, US', null, null, 'US'],
  ['Remote in Canada', null, null, 'CA'],
  ['Remote - United States', null, null, 'US'],
  ['Hybrid | Chicago, IL', 'Chicago', 'IL', 'US'],
  ['Zürich', 'Zürich', null, null],
  ['Springfield', 'Springfield', null, null],
];

describe('parseLocation', () => {
  it.each(CASES)('parses %s', (input, city, regionCode, countryCode) => {
    const location = parseLocation(input);
    expect({
      city: location.city,
      regionCode: location.regionCode,
      countryCode: location.countryCode,
    }).toEqual({
      city,
      regionCode,
      countryCode,
    });
    expect(location.raw).toBe(input);
  });

  it('keeps an unrecognized region as text', () => {
    expect(parseLocation('Bengaluru, Karnataka, India')).toMatchObject({
      region: 'Karnataka',
      regionCode: null,
    });
    expect(parseLocation('Lyon, Auvergne-Rhône-Alpes')).toMatchObject({
      city: 'Lyon',
      region: 'Auvergne-Rhône-Alpes',
      countryCode: null,
    });
  });

  it('fills in region and country names', () => {
    expect(parseLocation('Austin, TX')).toMatchObject({
      region: 'Texas',
      country: 'United States',
    });
  });

  it.each([
    [''],
    ['   '],
    ['Remote'],
    ['Anywhere'],
    ['Fully Remote'],
    ['Worldwide'],
    ['N/A'],
    ['Multiple Locations'],
  ])('finds no place in %j', (input) => {
    const location = parseLocation(input);
    expect([location.city, location.region, location.country]).toEqual([null, null, null]);
  });

  it('handles non-strings', () => {
    for (const value of [null, undefined, 5, {}, []]) {
      expect(parseLocation(value)).toEqual({
        raw: '',
        city: null,
        region: null,
        regionCode: null,
        country: null,
        countryCode: null,
      });
    }
  });

  it('does not treat lowercase words as codes', () => {
    expect(parseLocation('Hillsboro, or nearby').regionCode).toBeNull();
  });
});

describe('normalizeLocation', () => {
  it('uses structured parts when given', () => {
    expect(
      normalizeLocation({ city: 'Seattle', region: 'Washington', country: 'United States' }),
    ).toEqual({
      raw: 'Seattle, Washington, United States',
      city: 'Seattle',
      region: 'Washington',
      regionCode: 'WA',
      country: 'United States',
      countryCode: 'US',
    });
  });

  it('infers the country from a state', () => {
    expect(normalizeLocation({ city: 'Reno', region: 'NV' })).toMatchObject({
      regionCode: 'NV',
      countryCode: 'US',
    });
  });

  it('does not attach a US state to another country', () => {
    // "CA" is a region code in the US but here the country says otherwise.
    expect(normalizeLocation({ city: 'Lyon', region: 'CA', country: 'France' })).toMatchObject({
      region: 'CA',
      regionCode: null,
      countryCode: 'FR',
    });
  });

  it('keeps unknown country names as text', () => {
    expect(normalizeLocation({ country: 'European Union' })).toMatchObject({
      country: 'European Union',
      countryCode: null,
    });
  });

  it('falls back to parsing the raw text', () => {
    expect(normalizeLocation({ raw: 'Denver, CO' })).toMatchObject({
      city: 'Denver',
      regionCode: 'CO',
    });
    expect(normalizeLocation('Denver, CO')).toMatchObject({ city: 'Denver', regionCode: 'CO' });
    expect(normalizeLocation({})).toMatchObject({ raw: '', city: null });
  });
});

describe('splitLocations', () => {
  it('splits on list separators but not commas', () => {
    expect(splitLocations('New York, NY; London, UK')).toEqual(['New York, NY', 'London, UK']);
    expect(splitLocations('Austin, TX | Remote')).toEqual(['Austin, TX', 'Remote']);
    expect(splitLocations('Boston, MA or Denver, CO')).toEqual(['Boston, MA', 'Denver, CO']);
    expect(splitLocations('Paris / Lyon')).toEqual(['Paris', 'Lyon']);
    expect(splitLocations('Portland, OR')).toEqual(['Portland, OR']);
  });

  it('returns nothing for empty or non-string input', () => {
    expect(splitLocations('')).toEqual([]);
    expect(splitLocations(null)).toEqual([]);
  });
});

describe('formatLocation', () => {
  it('prefers codes and falls back to raw text', () => {
    expect(formatLocation(parseLocation('Austin, Texas, United States'))).toBe('Austin, TX, US');
    expect(formatLocation(parseLocation('London, UK'))).toBe('London, GB');
    expect(formatLocation(parseLocation('Remote'))).toBe('Remote');
  });
});

describe('resolveCountry', () => {
  it('accepts names and codes in any case', () => {
    expect(resolveCountry('de')).toEqual({ code: 'DE', name: 'Germany' });
    expect(resolveCountry('United Kingdom')).toEqual({ code: 'GB', name: 'United Kingdom' });
    expect(resolveCountry('Atlantis')).toBeNull();
    expect(resolveCountry('')).toBeNull();
    expect(resolveCountry(7)).toBeNull();
  });
});
