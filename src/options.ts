import type { UrlOptions } from './utils/url.js';

/** Options shared by every parser and by `normalizeListing`. All are optional. */
export interface ProcessingOptions {
  /** Company name to use when the source does not carry one (Lever and Ashby feeds do not). */
  company?: string;
  /** The current time, used for expiry checks. Pass a fixed value for reproducible output. */
  now?: Date;
  /** Read `03/04/2026` as 3 April. Default false (March 4). */
  dayFirst?: boolean;
  /** Currency a bare `$` stands for. Default `USD`; null leaves it unresolved. */
  defaultDollarCurrency?: string | null;
  /** Guess hourly or yearly from the amount when salary text names no period. Default true. */
  inferSalaryPeriod?: boolean;
  /** Look for a pay range in the description when the source has no salary field. Default true. */
  extractSalaryFromDescription?: boolean;
  /** Look for workplace statements ("this role is fully remote") in the description. Default true. */
  scanDescriptionForWorkplace?: boolean;
  /** Treat listings with a physical location and no workplace signal as onsite. Default false. */
  assumeOnsiteWhenLocated?: boolean;
  /** Look for "Apply by ..." deadlines in the description. Default true. */
  detectDeadlineInText?: boolean;
  /** Assume listings expire this many days after posting when no expiry is known. Default: off. */
  defaultTtlDays?: number;
  /** Keep the HTML description on the listing. Default true; false saves memory in large batches. */
  keepDescriptionHtml?: boolean;
  /** Truncate plain-text descriptions to this many characters. Default: no limit. */
  maxDescriptionLength?: number;
  /** Include Ashby postings marked `isListed: false` (reachable by direct link only). Default false. */
  includeUnlisted?: boolean;
  /** URL canonicalization settings. */
  url?: UrlOptions;
}
