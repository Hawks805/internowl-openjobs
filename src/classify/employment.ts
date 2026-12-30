import type { EmploymentType } from '../types.js';
import { classifyInternship } from './internship.js';

export interface EmploymentSignals {
  /** Source-provided value: `FULL_TIME`, `FullTime`, `Regular Full Time (Salary)`, `Contract`... */
  hint?: unknown;
  title?: string | null;
  description?: string | null;
}

const RULES: ReadonlyArray<[RegExp, EmploymentType]> = [
  [/\bintern(?:ship)?s?\b|\bco-?op\b|\bapprentice(?:ship)?\b|\bworking student\b/i, 'internship'],
  [/\bvolunteer\b|\bunpaid\b|\bpro bono\b/i, 'volunteer'],
  [/\bper[- ]?diem\b|\bprn\b/i, 'per_diem'],
  [/\bcontract(?:or|ors)?\b|\bfreelance(?:r)?\b|\bconsultant\b|\b1099\b|\bc2c\b|\bcorp[- ]to[- ]corp\b/i, 'contract'],
  [/\btemp(?:orary)?\b|\bseasonal\b|\bfixed[- ]term\b|\bshort[- ]term\b/i, 'temporary'],
  [/\bpart[- ]?time\b/i, 'part_time'],
  [/\bfull[- ]?time\b|\bpermanent\b|\bregular\b/i, 'full_time'],
  [/\bother\b/i, 'other'],
]; // prettier-ignore

/**
 * Rules that are safe to apply anywhere in a title. "Contract", "temporary",
 * "consultant" and "volunteer" are missing on purpose: a Contract Specialist,
 * a Temporary Works Engineer, a Senior Consultant and a Volunteer Coordinator
 * are ordinary jobs. Those words count only inside a label (see below).
 */
const TITLE_RULES: ReadonlyArray<[RegExp, EmploymentType]> = [
  [/\bper[- ]?diem\b|\bprn\b/i, 'per_diem'],
  [/\bfreelance(?:r)?\b|\b1099\b|\bc2c\b|\bcorp[- ]to[- ]corp\b|\bindependent contractor\b|\b\d{1,2}[- ]?(?:month|week)s?[- ]contract\b/i, 'contract'],
  [/\bseasonal\b/i, 'temporary'],
  [/\bpart[- ]?time\b/i, 'part_time'],
  [/\bfull[- ]?time\b/i, 'full_time'],
]; // prettier-ignore

/** The parts of a title that describe the job's terms: "(Contract)", "- Temporary", "| Part-Time". */
function titleLabels(title: string): string[] {
  const labels: string[] = [];
  for (const match of title.matchAll(/[([]([^()[\]]{1,60})[)\]]/g)) labels.push(match[1]!);
  const tail = /\s[-–—|]\s([^-–—|]{1,40})$/.exec(title);
  if (tail) labels.push(tail[1]!);
  if (
    /^volunteer\s(?!coordinator|manager|director|engagement|program|services|recruit|lead)/i.test(
      title,
    )
  ) {
    labels.push('volunteer');
  }
  return labels;
}

function fromTitle(input: string): EmploymentType | null {
  const title = input.slice(0, 500);
  for (const label of titleLabels(title)) {
    const type = fromText(label);
    if (type && type !== 'internship' && type !== 'other') return type;
  }
  for (const [pattern, type] of TITLE_RULES) {
    if (pattern.test(title)) return type;
  }
  return null;
}

function fromText(text: string): EmploymentType | null {
  // "FULL_TIME", "FullTime" and "per-diem" all become spaced words first.
  const spaced = text.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
  for (const [pattern, type] of RULES) {
    if (pattern.test(spaced)) return type;
  }
  return null;
}

/**
 * Maps a source's employment value, and failing that the title, onto a fixed
 * set of employment types. Accepts schema.org constants (`FULL_TIME`,
 * `CONTRACTOR`, `INTERN`), Ashby's enum (`FullTime`, `Intern`), and free text
 * such as Lever's commitment field. When a value lists several types, the most
 * specific one wins (internship over contract over full-time).
 */
export function classifyEmploymentType(signals: EmploymentSignals): EmploymentType {
  const hints = Array.isArray(signals.hint) ? signals.hint : [signals.hint];
  const fromHints = hints
    .filter((hint): hint is string => typeof hint === 'string' && hint.trim() !== '')
    .map((hint) => fromText(hint))
    .filter((type): type is EmploymentType => type !== null);

  const internship = classifyInternship({
    title: signals.title,
    employmentHint: hints,
    description: signals.description,
  });
  if (internship.isInternship) return 'internship';

  if (fromHints.length > 0) {
    const order = RULES.map(([, type]) => type);
    // A staff role mislabelled as an internship falls through to the next hint.
    const ranked = fromHints
      .filter((type) => type !== 'internship')
      .sort((a, b) => order.indexOf(a) - order.indexOf(b));
    if (ranked[0]) return ranked[0];
  }

  if (signals.title) {
    const type = fromTitle(signals.title);
    if (type) return type;
  }
  return 'unknown';
}
