import type { JobLocation } from './types.js';
import { formatLocation } from './normalize/location.js';
import { foldText, hashString } from './utils/text.js';

// Legal-form words are removed only from the end of a name: "SA Health" and
// "Health Group" are different organizations.
const COMPANY_SUFFIX =
  / (?:inc|incorporated|llc|l l c|ltd|limited|corp|corporation|co|company|gmbh|ag|plc|sa|s a|bv|b v|pty|pte|llp|lp|holdings|group)$/;

const TITLE_ABBREVIATIONS: ReadonlyArray<[RegExp, string]> = [
  [/\bsr\b/g, 'senior'],
  [/\bjr\b/g, 'junior'],
  [/\bmgr\b/g, 'manager'],
  [/\bassoc\b/g, 'associate'],
  [/\basst\b/g, 'assistant'],
  [/\bvp\b/g, 'vice president'],
  [/\bswe\b/g, 'software engineer'],
  [/\bdev\b/g, 'developer'],
  [/\bintern(?:ship)?s?\b/g, 'intern'],
];

/** `Acme Robotics, Inc.` and `ACME Robotics` both become `acme robotics`. */
export function normalizeCompanyName(company: string | null | undefined): string {
  if (!company) return '';
  let name = foldText(company);
  // "Acme Holdings Pty Ltd" carries several; a name is never stripped to nothing.
  for (let i = 0; i < 4 && COMPANY_SUFFIX.test(name); i++) name = name.replace(COMPANY_SUFFIX, '');
  return name;
}

/** Folds case, punctuation and common abbreviations out of a job title. */
export function normalizeTitle(title: string | null | undefined): string {
  if (!title) return '';
  let text = foldText(title);
  for (const [pattern, replacement] of TITLE_ABBREVIATIONS)
    text = text.replace(pattern, replacement);
  return text.replace(/\s+/g, ' ').trim();
}

export function normalizeLocationKey(location: JobLocation | undefined): string {
  return location ? foldText(formatLocation(location)) : '';
}

/**
 * A stable identity for "this role at this company in this place". Two
 * listings with the same fingerprint are candidates for being the same job.
 */
export function computeFingerprint(listing: {
  company: string | null;
  title: string;
  locations: JobLocation[];
}): string {
  return hashString(
    [
      normalizeCompanyName(listing.company),
      normalizeTitle(listing.title),
      normalizeLocationKey(listing.locations[0]),
    ].join('|'),
  );
}
