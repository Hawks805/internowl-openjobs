import type { WorkplaceType } from '../types.js';

export interface WorkplaceSignals {
  /** Source-provided value: `remote`, `Hybrid`, `on-site`, `OnSite`, `TELECOMMUTE`... */
  hint?: unknown;
  /** Explicit remote flag from the source. */
  remote?: boolean;
  title?: string | null;
  /** Raw location text. */
  location?: string | null;
  description?: string | null;
}

export interface WorkplaceOptions {
  /** Look for workplace statements in the description. Default true. */
  scanDescription?: boolean;
  /** Treat a listing with a physical location and no other signal as onsite. Default false. */
  assumeOnsiteWhenLocated?: boolean;
}

const HYBRID = /\bhybrid\b/i;
const REMOTE =
  /\b(?:remote|work(?:ing)? from home|wfh|telecommut(?:e|ing)|home[- ]based|distributed team|work from anywhere)\b/i;
const NOT_REMOTE =
  /\b(?:not|non|no)[- ]+(?:an? )?(?:fully |100% |completely |entirely )?remote\b|\bremote (?:work )?(?:is )?not\b|\bremote\s?[:=]\s?(?:no|false|n)\b/i;
const NOT_HYBRID =
  /\b(?:not|no|don't|do not|cannot|can't|unable to)\b[^.\n]{0,30}\bhybrid\b|\bhybrid\s?[:=]\s?(?:no|false|n)\b/i;

// "Remote Sensing Scientist" and "Hybrid Cloud Architect" name a subject, not
// a working arrangement. These phrases are removed before the title is read.
const SUBJECT_PHRASES =
  /\bremote(?:ly)?[- ](?:sensing|sensed|control(?:s|led)?|monitoring|access|desktop|patient|operated|pilot(?:ed)?|site|sites|area|areas|communit(?:y|ies))\b|\bhybrid[- ](?:cloud|multi-?cloud|vehicles?|electric|powertrains?|propulsion|engines?|batter(?:y|ies)|infrastructure|systems?|mobile|apps?|events?|learning|seeds?|corn|closed[- ]loop)\b|\bhome[- ]based (?:care|health|healthcare|services?|therapy|support|visiting)\b/gi;
const ONSITE = /\b(?:on[- ]?site|in[- ]office|in[- ]person|office[- ]based)\b/i;

const DESCRIPTION_HYBRID =
  /\bhybrid (?:role|position|work|working|schedule|model|environment|arrangement)\b|\b(?:days?|times?) (?:per|a|each) week (?:in|at|from) (?:the|our|an?) office\b|\bin[- ]office (?:\d|one|two|three|four) days?\b/i;
const DESCRIPTION_REMOTE =
  /\b(?:fully|100%|completely|entirely) remote\b|\bremote[- ]first\b|\b(?:this|the) (?:role|position|job|opportunity) is (?:a )?remote\b|\bremote (?:role|position|opportunity)\b|\bwork from anywhere\b/i;
const DESCRIPTION_ONSITE =
  /\b(?:this|the) (?:role|position|job) is (?:fully |an? )?(?:on[- ]?site|in[- ]person|in[- ]office)\b|\b(?:fully|100%) (?:on[- ]?site|in[- ]office|in[- ]person)\b|\bon[- ]?site (?:role|position)\b/i;
// Checked before the hybrid pattern, which would otherwise match "days a week in the office".
const DESCRIPTION_FULL_WEEK =
  /\b(?:five|5) days (?:per|a|each) week (?:in|at|from) (?:the|our|an?) office\b|\bin[- ]office (?:5|five) days\b/i;

function fromHint(hint: unknown): WorkplaceType | null {
  if (typeof hint !== 'string') return null;
  const value = hint
    .slice(0, 200)
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  if (value === '') return null;
  // "Not remote" and "Remote: No" rule remote out without saying what applies.
  if (NOT_REMOTE.test(hint.slice(0, 200))) return ONSITE.test(hint) ? 'onsite' : null;
  if (value.includes('hybrid')) return 'hybrid';
  if (value.includes('remote') || value.includes('telecommute')) return 'remote';
  if (value.includes('onsite') || value.includes('inoffice') || value.includes('inperson')) {
    return 'onsite';
  }
  return null;
}

function fromShortText(input: string): WorkplaceType | null {
  const text = input.slice(0, 2000).replace(SUBJECT_PHRASES, ' ');
  if (HYBRID.test(text) && !NOT_HYBRID.test(text)) return 'hybrid';
  if (NOT_REMOTE.test(text)) return ONSITE.test(text) ? 'onsite' : null;
  if (REMOTE.test(text)) return 'remote';
  if (ONSITE.test(text)) return 'onsite';
  return null;
}

/**
 * Classifies where the work happens. Signals are consulted from most to least
 * reliable: the source's own workplace field, its remote flag, the title and
 * location text, then explicit statements in the description. A passing
 * mention of "remote" in a description is not enough.
 */
export function classifyWorkplace(
  signals: WorkplaceSignals,
  options: WorkplaceOptions = {},
): WorkplaceType {
  const hinted = fromHint(signals.hint);
  if (hinted) return hinted;

  const short = [signals.title, signals.location].filter(Boolean).join(' | ');
  const fromText = short ? fromShortText(short) : null;
  // An explicit flag says "remote-capable"; text saying hybrid is more specific.
  if (signals.remote === true) return fromText === 'hybrid' ? 'hybrid' : 'remote';
  if (fromText) return fromText;

  if (options.scanDescription !== false && signals.description) {
    const text = signals.description;
    if (DESCRIPTION_FULL_WEEK.test(text)) return 'onsite';
    if (DESCRIPTION_HYBRID.test(text) && !NOT_HYBRID.test(text)) return 'hybrid';
    if (DESCRIPTION_ONSITE.test(text)) return 'onsite';
    if (DESCRIPTION_REMOTE.test(text) && !NOT_REMOTE.test(text)) return 'remote';
  }

  if (signals.remote === false && options.assumeOnsiteWhenLocated !== false && signals.location) {
    return 'onsite';
  }
  if (options.assumeOnsiteWhenLocated && signals.location?.trim()) return 'onsite';
  return 'unknown';
}
