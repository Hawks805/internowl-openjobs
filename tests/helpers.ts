import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeListing } from '../src/index.js';
import type { JobListing, ListingDraft } from '../src/index.js';

/** A fixed "now" so expiry and date checks do not depend on when tests run. */
export const NOW = new Date('2026-12-30T12:00:00Z');

export function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
}

export function fixtureJson(name: string): unknown {
  return JSON.parse(fixture(name));
}

/** Builds a normalized listing from a few fields, for tests that need listings as input. */
export function listing(overrides: Partial<ListingDraft> = {}): JobListing {
  return normalizeListing(
    {
      source: 'generic',
      title: 'Software Engineer',
      company: 'Acme',
      locations: ['Austin, TX'],
      url: 'https://acme.test/jobs/1',
      ...overrides,
    },
    { now: NOW },
  );
}
