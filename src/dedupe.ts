import { normalizeCompanyName, normalizeLocationKey, normalizeTitle } from './fingerprint.js';
import type { JobListing } from './types.js';
import { foldText } from './utils/text.js';

export type DuplicateReason = 'same-source-id' | 'same-url' | 'same-fingerprint' | 'similar-title';

export interface DedupeOptions {
  /**
   * Which copy of a duplicated listing to keep.
   * - `most-complete` (default): the one with the most fields filled in.
   * - `first`: the one that appears first in the input.
   * - `newest`: the one with the latest `updatedAt` or `postedAt`.
   */
  keep?: 'most-complete' | 'first' | 'newest';
  /**
   * Also match titles that differ only by filler words ("the", "team"), a
   * workplace label ("(Remote)") or a plural. Default true.
   */
  fuzzy?: boolean;
  /**
   * Two listings that match on company, title and location are still treated
   * as different jobs when both have descriptions less similar than this
   * (0 to 1). Default 0.75. Set to 0 to ignore descriptions.
   */
  descriptionThreshold?: number;
}

export interface DuplicateGroup {
  /** The listing that was kept. */
  kept: JobListing;
  /** The listings that were judged to be copies of it. */
  duplicates: JobListing[];
  /** Why the members of this group were linked. */
  reasons: DuplicateReason[];
}

export interface DedupeResult {
  /** The input with duplicates removed, in original order. */
  unique: JobListing[];
  groups: DuplicateGroup[];
  /** Number of listings removed. */
  removed: number;
}

interface Prepared {
  listing: JobListing;
  index: number;
  company: string;
  title: string;
  /** The title with filler removed, used to match near-identical titles. */
  looseTitle: string;
  location: string;
  description: Set<string> | null;
}

/** Sørensen–Dice coefficient over word sets: 1 for identical sets, 0 for disjoint ones. */
function dice(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const token of small) if (large.has(token)) shared += 1;
  return (2 * shared) / (a.size + b.size);
}

/** Words that can come and go in a title without changing which job it is. */
const NOISE_WORDS = new Set([
  'a', 'an', 'the', 'of', 'for', 'in', 'at', 'team', 'role', 'position', 'opening',
]); // prettier-ignore

// "(Remote)", "[Hybrid]", "(m/f/d)" and a trailing "- Remote" are labels added
// to a title, not part of the role. "Remote Sensing Engineer" is left alone.
const BRACKETED_LABEL = /[([](?:remote|hybrid|on-?site|[mfwdx](?:\/[mfwdx]){1,3})[)\]]/gi;
const TRAILING_LABEL = /\s[-–—|,]\s?(?:remote|hybrid|on-?site)\s?$/i;

/**
 * Reduces a title to the words that decide which role it is, in order.
 * Filler words and workplace labels are dropped and plural endings removed,
 * so "Account Managers (Remote)" and "Account Manager" agree. Any other
 * difference, including word order, keeps two titles apart.
 */
function looseTitleKey(title: string): string {
  const stripped = title.slice(0, 300).replace(BRACKETED_LABEL, ' ').replace(TRAILING_LABEL, ' ');
  const words = normalizeTitle(stripped)
    .split(' ')
    .filter((word) => word !== '' && !NOISE_WORDS.has(word))
    .map((word) =>
      word.length >= 5 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word,
    );
  return words.join(' ');
}

function descriptionTokens(listing: JobListing): Set<string> | null {
  if (!listing.descriptionText) return null;
  const words = foldText(listing.descriptionText.slice(0, 8000))
    .split(' ')
    .filter((word) => word.length > 3);
  return words.length >= 12 ? new Set(words) : null;
}

/** At most this many distinct jobs are tracked per title, which bounds the work. */
const MAX_VARIANTS = 16;

function completeness(listing: JobListing): number {
  let score = 0;
  for (const value of Object.values(listing)) {
    if (Array.isArray(value)) score += value.length > 0 ? 1 : 0;
    else if (value !== null && value !== '' && value !== 'unknown' && value !== false) score += 1;
  }
  return score;
}

function timestamp(listing: JobListing): number {
  const value = listing.updatedAt ?? listing.postedAt;
  return value ? Date.parse(value) : 0;
}

class DisjointSet {
  private readonly parent: number[];
  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, index) => index);
  }
  find(index: number): number {
    let root = index;
    while (this.parent[root] !== root) root = this.parent[root]!;
    while (this.parent[index] !== root) {
      const next = this.parent[index]!;
      this.parent[index] = root;
      index = next;
    }
    return root;
  }
  union(a: number, b: number): void {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA !== rootB) this.parent[Math.max(rootA, rootB)] = Math.min(rootA, rootB);
  }
}

/**
 * Finds listings that describe the same job and keeps one of each.
 *
 * Listings are linked when they share a source id or a canonical URL and have
 * the same title; when they share a fingerprint (company + title + location,
 * after expanding abbreviations such as "Sr."); or when they are at the same
 * company and place and their titles differ only by filler words, a workplace
 * label or a plural.
 *
 * Matches that rest on company, title and location are rejected when both
 * descriptions are present and clearly different, so two distinct openings
 * with the same title are not merged. Listings without a company are only
 * ever linked by id or URL.
 */
export function dedupeListings(listings: JobListing[], options: DedupeOptions = {}): DedupeResult {
  const keep = options.keep ?? 'most-complete';
  const descriptionThreshold = options.descriptionThreshold ?? 0.75;

  const prepared: Prepared[] = listings.map((listing, index) => {
    const title = normalizeTitle(listing.title);
    return {
      listing,
      index,
      company: normalizeCompanyName(listing.company),
      title,
      looseTitle: options.fuzzy === false ? title : looseTitleKey(listing.title) || title,
      location: normalizeLocationKey(listing.locations[0]),
      description: descriptionThreshold > 0 ? descriptionTokens(listing) : null,
    };
  });

  const sets = new DisjointSet(listings.length);
  const reasons = new Map<string, Set<DuplicateReason>>();
  const link = (a: number, b: number, reason: DuplicateReason): void => {
    sets.union(a, b);
    const key = `${Math.min(a, b)}:${Math.max(a, b)}`;
    const existing = reasons.get(key);
    if (existing) existing.add(reason);
    else reasons.set(key, new Set([reason]));
  };

  const sameJobByContent = (a: Prepared, b: Prepared): boolean => {
    if (a.title !== b.title && a.listing.isInternship !== b.listing.isInternship) return false;
    const bothDescribed = a.description !== null && b.description !== null;
    // Two postings that the same source numbers differently are separate
    // requisitions unless their descriptions show they are the same text.
    const differentIds =
      a.listing.source === b.listing.source &&
      a.listing.sourceId !== null &&
      b.listing.sourceId !== null &&
      a.listing.sourceId !== b.listing.sourceId;
    if (!bothDescribed) return !differentIds || descriptionThreshold <= 0;
    return dice(a.description!, b.description!) >= descriptionThreshold;
  };

  // Exact keys. An id or a URL alone is not enough: feeds from different
  // employers both number their jobs 1, 2, 3, and some feeds give every job
  // the URL of the careers page. A second field has to agree: the same id
  // needs the same title or URL, and the same URL needs the same title or id.
  const sameId = (x: Prepared, y: Prepared): boolean =>
    x.listing.sourceId !== null &&
    x.listing.source === y.listing.source &&
    x.listing.sourceId === y.listing.sourceId;
  const byKey = new Map<string, Prepared[]>();
  const exact = (
    key: string,
    item: Prepared,
    reason: DuplicateReason,
    confirms: (seen: Prepared) => boolean,
  ): void => {
    const seen = byKey.get(key);
    if (!seen) {
      byKey.set(key, [item]);
      return;
    }
    const match = seen.find(confirms);
    if (match) link(match.index, item.index, reason);
    else if (seen.length < MAX_VARIANTS) seen.push(item);
  };
  for (const item of prepared) {
    const { listing } = item;
    if (listing.sourceId) {
      exact(
        `id|${listing.source}|${listing.sourceId}|${item.company}`,
        item,
        'same-source-id',
        (seen) =>
          seen.title === item.title || (listing.url !== null && seen.listing.url === listing.url),
      );
    }
    if (listing.url) {
      exact(
        `url|${listing.url}`,
        item,
        'same-url',
        (seen) => seen.title === item.title || sameId(seen, item),
      );
    }
  }

  // Content keys. One pass over buckets of (company, title, location); within
  // a bucket each listing is compared with a bounded number of earlier ones.
  const buckets = new Map<string, Prepared[]>();
  for (const item of prepared) {
    // Without a company, the same title in the same city is most likely two
    // different employers.
    if (item.title === '' || item.company === '') continue;
    const key = `${item.company}|${item.looseTitle}|${item.location}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(item);
    else buckets.set(key, [item]);
  }
  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue;
    const variants: Prepared[] = [];
    for (const item of bucket) {
      const match = variants.find((variant) => sameJobByContent(variant, item));
      if (match) {
        const reason = match.title === item.title ? 'same-fingerprint' : 'similar-title';
        link(match.index, item.index, reason);
      } else if (variants.length < MAX_VARIANTS) {
        variants.push(item);
      }
    }
  }

  const members = new Map<number, Prepared[]>();
  for (const item of prepared) {
    const root = sets.find(item.index);
    const group = members.get(root);
    if (group) group.push(item);
    else members.set(root, [item]);
  }

  const reasonsByRoot = new Map<number, Set<DuplicateReason>>();
  for (const [key, value] of reasons) {
    const root = sets.find(Number(key.slice(0, key.indexOf(':'))));
    const existing = reasonsByRoot.get(root) ?? new Set<DuplicateReason>();
    for (const reason of value) existing.add(reason);
    reasonsByRoot.set(root, existing);
  }

  const keptIndexes = new Set<number>();
  const groups: DuplicateGroup[] = [];
  for (const group of members.values()) {
    let winner = group[0]!;
    if (keep !== 'first') {
      const rank = keep === 'newest' ? timestamp : completeness;
      for (const item of group) {
        if (rank(item.listing) > rank(winner.listing)) winner = item;
      }
    }
    keptIndexes.add(winner.index);
    if (group.length === 1) continue;

    groups.push({
      kept: winner.listing,
      duplicates: group.filter((item) => item !== winner).map((item) => item.listing),
      reasons: [...(reasonsByRoot.get(sets.find(winner.index)) ?? [])],
    });
  }

  const unique = listings.filter((_, index) => keptIndexes.has(index));
  return { unique, groups, removed: listings.length - unique.length };
}

/** True when two listings would be merged by {@link dedupeListings}. */
export function areDuplicates(a: JobListing, b: JobListing, options: DedupeOptions = {}): boolean {
  return dedupeListings([a, b], options).removed === 1;
}
