import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import * as api from '../src/index.js';

it('exports the same version as package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  };
  expect(api.VERSION).toBe(pkg.version);
});

it('exposes the documented entry points', () => {
  for (const name of [
    'processBatch',
    'parseListings',
    'detectSource',
    'parseGreenhouse',
    'parseLever',
    'parseAshby',
    'parseSchemaOrg',
    'parseGeneric',
    'normalizeListing',
    'dedupeListings',
    'validateListing',
    'findMissingFields',
    'toJson',
    'toCsv',
    'parseSalary',
    'detectCurrency',
    'parseLocation',
    'classifyWorkplace',
    'classifyEmploymentType',
    'classifyInternship',
    'detectExpiration',
    'cleanHtml',
    'toIsoDate',
    'normalizeUrl',
    'fetchBoard',
    'OpenJobsError',
  ]) {
    expect(typeof (api as Record<string, unknown>)[name], name).toBe('function');
  }
});
