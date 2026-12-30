import type { JobLocation, LocationInput } from '../types.js';
import { CA_PROVINCES, CITY_COUNTRY, COUNTRIES, US_STATES } from './location-data.js';

interface Region {
  code: string;
  name: string;
  countryCode: 'US' | 'CA';
}

interface Country {
  code: string;
  name: string;
}

function fold(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const REGION_BY_CODE = new Map<string, Region>();
const REGION_BY_NAME = new Map<string, Region>();
for (const [code, name] of Object.entries(US_STATES)) {
  const region: Region = { code, name, countryCode: 'US' };
  REGION_BY_CODE.set(code, region);
  REGION_BY_NAME.set(fold(name), region);
}
for (const [code, name] of Object.entries(CA_PROVINCES)) {
  const region: Region = { code, name, countryCode: 'CA' };
  REGION_BY_CODE.set(code, region);
  REGION_BY_NAME.set(fold(name), region);
}
REGION_BY_NAME.set('washington dc', REGION_BY_CODE.get('DC')!);
REGION_BY_NAME.set('washington d.c.', REGION_BY_CODE.get('DC')!);
REGION_BY_NAME.set('d.c.', REGION_BY_CODE.get('DC')!);
REGION_BY_NAME.set('québec', REGION_BY_CODE.get('QC')!);

const COUNTRY_BY_CODE = new Map<string, Country>();
const COUNTRY_BY_NAME = new Map<string, Country>();
for (const [code, name, ...aliases] of COUNTRIES) {
  const country: Country = { code, name };
  COUNTRY_BY_CODE.set(code, country);
  COUNTRY_BY_NAME.set(fold(name), country);
  for (const alias of aliases) COUNTRY_BY_NAME.set(fold(alias), country);
}
// Three-letter and legacy codes that feeds use in place of alpha-2.
COUNTRY_BY_CODE.set('USA', COUNTRY_BY_CODE.get('US')!);
COUNTRY_BY_CODE.set('UK', COUNTRY_BY_CODE.get('GB')!);
COUNTRY_BY_CODE.set('GBR', COUNTRY_BY_CODE.get('GB')!);
COUNTRY_BY_CODE.set('CAN', COUNTRY_BY_CODE.get('CA')!);
COUNTRY_BY_CODE.set('DEU', COUNTRY_BY_CODE.get('DE')!);
COUNTRY_BY_CODE.set('FRA', COUNTRY_BY_CODE.get('FR')!);
COUNTRY_BY_CODE.set('IND', COUNTRY_BY_CODE.get('IN')!);
COUNTRY_BY_CODE.set('AUS', COUNTRY_BY_CODE.get('AU')!);

const WORKPLACE_WORDS =
  /\b(?:fully\s+)?(?:remote|hybrid|on-?site|in-?office|work from home|wfh|virtual|telecommute)\b/gi;
const NON_PLACE =
  /^(?:anywhere|worldwide|global|multiple locations?|various|n\/?a|tbd|none|eu|emea|apac|latam|anz|-)?$/i;

/** Location strings are short; anything longer is cut before pattern matching. */
const MAX_LOCATION_TEXT = 300;

const CITY_COUNTRY_CODE = new Map<string, string>(CITY_COUNTRY);

/** Single-token places that name a city and its region at once. */
const METRO_ALIASES = new Map<string, { city: string; regionCode: string }>([
  ['nyc', { city: 'New York', regionCode: 'NY' }],
  ['new york city', { city: 'New York', regionCode: 'NY' }],
  ['new york', { city: 'New York', regionCode: 'NY' }],
  ['washington dc', { city: 'Washington', regionCode: 'DC' }],
  ['washington d.c.', { city: 'Washington', regionCode: 'DC' }],
  ['sf', { city: 'San Francisco', regionCode: 'CA' }],
  ['san francisco bay area', { city: 'San Francisco', regionCode: 'CA' }],
]);

/**
 * `anyCase` accepts codes in lowercase or mixed case. It is used only for the
 * part after a comma (`austin, tx`); on its own, "in" or "or" is a word.
 */
function lookupCountry(part: string, anyCase = false): Country | null {
  const byName = COUNTRY_BY_NAME.get(fold(part));
  if (byName) return byName;
  const code = anyCase ? part.toUpperCase() : part;
  return /^[A-Z]{2,3}$/.test(code) ? (COUNTRY_BY_CODE.get(code) ?? null) : null;
}

function lookupRegion(part: string, anyCase = false): Region | null {
  const code = anyCase ? part.toUpperCase() : part;
  if (/^[A-Z]{2}$/.test(code)) return REGION_BY_CODE.get(code) ?? null;
  return REGION_BY_NAME.get(fold(part)) ?? null;
}

function empty(raw: string): JobLocation {
  return { raw, city: null, region: null, regionCode: null, country: null, countryCode: null };
}

function withCountry(location: JobLocation, country: Country): JobLocation {
  location.country = country.name;
  location.countryCode = country.code;
  return location;
}

function withRegion(location: JobLocation, region: Region): JobLocation {
  location.region = region.name;
  location.regionCode = region.code;
  if (location.countryCode === null)
    withCountry(location, COUNTRY_BY_CODE.get(region.countryCode)!);
  return location;
}

/**
 * Splits a free-text location into city, region and country.
 *
 * Handles `City, ST`, `City, State, Country`, `City, Country`, bare states and
 * countries, postal codes, and workplace words mixed in (`Remote - Austin, TX`).
 *
 * A two-letter code after a city is read as a US state or Canadian province
 * before it is read as a country, because that is what job boards mean far
 * more often: `Wilmington, DE` is Delaware. The exception is a short list of
 * large cities abroad (`Berlin, DE`, `Tel Aviv, IL`, `Bangalore, IN`). For any
 * other city, write the country name or add a third part
 * (`Leipzig, Saxony, DE`).
 */
export function parseLocation(input: unknown): JobLocation {
  const raw = typeof input === 'string' ? input.trim().slice(0, MAX_LOCATION_TEXT) : '';
  const location = empty(raw);
  if (raw === '') return location;

  const text = raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b\d{1,3}\s?%/g, ' ')
    .replace(WORKPLACE_WORDS, ' ')
    .replace(/\b\d{5}(?:-\d{4})?\b/g, ' ')
    .replace(/\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b/g, ' ')
    // UK postcodes such as EC1A 1BB or M1 1AE.
    .replace(/\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/g, ' ')
    .replace(/\s+[-–—:|]\s+/g, ', ')
    .replace(/^[\s,\-–—:|]+|[\s,\-–—:|]+$/g, '');

  const parts = text
    .split(',')
    .map((part) =>
      part
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^(?:in|within|from|based in)\s+/i, ''),
    )
    .filter((part) => part !== '' && !NON_PLACE.test(part));
  if (parts.length === 0) return location;

  const last = parts[parts.length - 1]!;

  if (parts.length === 1) {
    const metro = METRO_ALIASES.get(fold(last));
    if (metro) {
      location.city = metro.city;
      return withRegion(location, REGION_BY_CODE.get(metro.regionCode)!);
    }
    // A lone "CA" is read as California, in line with the rule above.
    const region = lookupRegion(last);
    if (region) return withRegion(location, region);
    const country = lookupCountry(last);
    if (country) return withCountry(location, country);
    location.city = last;
    return location;
  }

  const before = parts[parts.length - 2]!;
  const regionBefore = lookupRegion(before);
  const lastRegion = lookupRegion(last, true);
  const lastCountry = lookupCountry(last, true);

  // "Tel Aviv, IL" and "Tbilisi, Georgia": a known foreign city decides
  // between a state and a country that share a code or a name.
  if (parts.length === 2 && lastCountry) {
    const cityCountry = CITY_COUNTRY_CODE.get(fold(before));
    if (cityCountry === lastCountry.code) {
      location.city = before;
      return withCountry(location, lastCountry);
    }
  }

  // City, Region, Country: the last part is a country even when it also
  // spells a state code ("Toronto, ON, CA").
  // A state written out by name ("Georgia") stays a state.
  const namedRegion = lastRegion !== null && last.length > 2;
  if (parts.length >= 3 && lastCountry && !namedRegion) {
    withCountry(location, lastCountry);
    if (regionBefore && regionBefore.countryCode === lastCountry.code) {
      withRegion(location, regionBefore);
    } else {
      location.region = before;
    }
    location.city = parts.slice(0, -2).join(', ');
    return location;
  }

  if (lastRegion) {
    withRegion(location, lastRegion);
    location.city = parts.slice(0, -1).join(', ');
    return location;
  }

  if (lastCountry) {
    withCountry(location, lastCountry);
    // "California, United States" is a region, not a city.
    if (parts.length === 2 && regionBefore && regionBefore.countryCode === lastCountry.code) {
      withRegion(location, regionBefore);
    } else {
      location.city = parts.slice(0, -1).join(', ');
    }
    return location;
  }

  // Nothing recognizable: keep the first part as the city and the rest as a region.
  location.city = parts[0]!;
  location.region = parts.slice(1).join(', ');
  return location;
}

/** Normalizes a location that already has some structure (Ashby, schema.org). */
export function normalizeLocation(input: string | LocationInput): JobLocation {
  if (typeof input === 'string') return parseLocation(input);
  const pieces = [input.city, input.region, input.country]
    .map((piece) => (typeof piece === 'string' ? piece.trim() : ''))
    .filter((piece) => piece !== '');
  const raw =
    typeof input.raw === 'string' && input.raw.trim() !== '' ? input.raw.trim() : pieces.join(', ');
  if (pieces.length === 0) return parseLocation(raw);

  const location = empty(raw);
  const country = typeof input.country === 'string' ? lookupCountry(input.country.trim()) : null;
  if (country) withCountry(location, country);
  else if (input.country?.trim()) location.country = input.country.trim();

  if (input.region?.trim()) {
    const region = lookupRegion(input.region.trim());
    if (region && (location.countryCode === null || location.countryCode === region.countryCode)) {
      withRegion(location, region);
    } else {
      location.region = input.region.trim();
    }
  }
  if (input.city?.trim()) location.city = input.city.trim();
  return location;
}

/**
 * Splits a field that lists several places (`New York, NY; London, UK` or
 * `Austin, TX | Remote`) into one string per place. Commas are left alone
 * because they separate city from region.
 */
export function splitLocations(input: unknown): string[] {
  if (typeof input !== 'string') return [];
  return input
    .slice(0, 5000)
    .split(/;|\||\n|•|\s\/\s|\sor\s/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/** Renders a location as `City, ST, CC`, or its raw text when nothing was recognized. */
export function formatLocation(location: JobLocation): string {
  const parts = [
    location.city,
    location.regionCode ?? location.region,
    location.countryCode ?? location.country,
  ].filter((part): part is string => typeof part === 'string' && part !== '');
  return parts.length > 0 ? parts.join(', ') : location.raw;
}

/** Looks up a country by name or ISO code. Returns its alpha-2 code and display name. */
export function resolveCountry(value: unknown): { code: string; name: string } | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const text = value.trim();
  return lookupCountry(text) ?? lookupCountry(text.toUpperCase());
}
