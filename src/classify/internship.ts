export interface InternshipSignals {
  title?: string | null;
  /** Source-provided employment value, e.g. `Intern`, `INTERN`, `Internship`, or a list of them. */
  employmentHint?: unknown;
  description?: string | null;
}

export interface InternshipResult {
  isInternship: boolean;
  /** 0 to 1. Above 0.5 means `isInternship` is true. */
  confidence: number;
  /** Which rules fired, for debugging and for tuning thresholds. */
  signals: string[];
}

const TITLE_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/\bintern(?:ship)?s?\b/i, 'title:intern'],
  // A co-op is also a kind of shop, bank and housing, and a coop is a
  // henhouse. The word counts when it opens the title ("Co-op, Finance"),
  // closes it ("Engineering Co-op") or is followed by a student-program word.
  // "REI Co-op Sales Specialist" and "Food Co-op Cashier" are neither.
  [
    /^\s?co-?op\b(?!\s(?:city|bank|market|grocery|store|housing|board|member))|(?<!\b(?:chicken|hen|poultry|pigeon|food|grocery|housing|credit)\s)\bco-?op\b(?=\s?(?:students?|program(?:me)?|term|position|placement|$|[,(|/–-]))/i,
    'title:co-op',
  ],
  [/\bapprentice(?:ship)?s?\b/i, 'title:apprentice'],
  [/\bsummer (?:analyst|associate|scholar|student|fellow)\b/i, 'title:summer-program'],
  [/\bworking student\b|\bwerkstudent(?:in)?\b/i, 'title:working-student'],
  [/\bpraktik(?:um|ant|antin)\b/i, 'title:praktikum'],
  [/\bstagiaire\b|\bbecari[oa]\b|\bpasante\b|\bestagi[aá]ri[oa]\b/i, 'title:intern-translated'],
  [
    /\b(?:industrial|year in industry|sandwich) placement\b|\bplacement (?:year|student)\b/i,
    'title:placement',
  ],
  [/\bstudent (?:researcher|worker|assistant|trainee)\b/i, 'title:student-role'],
];

/** Roles that run or recruit for an intern program rather than being one. */
const INTERN_WORD = '(?:intern(?:ship)?s?|co-?op|apprentice(?:ship)?s?)';
const STAFF_WORD =
  '(?:manager|coordinator|lead|director|recruiter|specialist|supervisor|mentor|advisor|administrator|head)';
const STAFF_ROLE = new RegExp(
  [
    // "Internship Program Manager", "Intern Housing Supervisor", "Apprenticeship Levy Manager"
    `\\b(?:${INTERN_WORD}|early[- ]careers?|university|campus)\\s(?:(?:program(?:me)?s?|housing|levy|education|experience|recruiting|recruitment|relations)\\s)?${STAFF_WORD}\\b`,
    // "Head of Internships", "Mentor for Interns"
    `\\b${STAFF_WORD}\\b[^,;|]{0,40}\\b(?:of|for)\\s(?:the\\s)?${INTERN_WORD}\\b`,
    // "Manager, Internship Program", "Recruiter, Interns & New Grads", "Director, Co-op Education"
    `\\b${STAFF_WORD},\\s${INTERN_WORD}\\s(?:program|education|recruit|experience|&|and)`,
  ].join('|'),
  'i',
);
/** Mentions of interns that say nothing about the role itself. */
const INCIDENTAL = /\b(?:ex|former|past)[- ]interns?\b/gi;

const DESCRIPTION_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/\b(?:currently )?(?:enrolled in|pursuing|working towards?) (?:an? |your )?(?:accredited |full[- ]time )?(?:bachelor|master|undergraduate|graduate|phd|doctoral|degree|university|college|b\.?s\.?|m\.?s\.?)/i, 'description:enrolled'],
  [/\bgraduat(?:ing|ion)(?: date)? (?:in|between|by|of)\b|\bexpected graduation\b|\bclass of 20\d\d\b/i, 'description:graduation-date'],
  [/\b(?:10|12|ten|twelve|\d{1,2})[- ]week (?:internship|program|programme)\b|\bsummer 20\d\d\b/i, 'description:fixed-term'],
  [/\breturn offer\b|\binternship program\b|\bour interns\b|\bas an intern\b/i, 'description:intern-language'],
]; // prettier-ignore

/**
 * Decides whether a listing is an internship (or an equivalent early-career
 * placement: co-op, apprenticeship, working student).
 *
 * The title and the source's employment type decide the outcome. Description
 * wording only adjusts confidence; on its own it never turns a listing into an
 * internship, because full-time postings routinely mention intern programs.
 * Titles such as "Internship Program Manager" are recognized as staff roles.
 */
export function classifyInternship(signals: InternshipSignals): InternshipResult {
  const fired: string[] = [];
  let score = 0;

  const hints = (
    Array.isArray(signals.employmentHint) ? signals.employmentHint : [signals.employmentHint]
  )
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.toLowerCase().replace(/[^a-z]/g, ''));
  if (
    hints.some(
      (hint) =>
        /^(?:intern|interns|internship|coop|apprentice|apprenticeship)$/.test(hint) ||
        hint.includes('internship'),
    )
  ) {
    fired.push('employment-type');
    score += 0.8;
  }

  const title = (signals.title ?? '').slice(0, 500).replace(INCIDENTAL, ' ');
  let titleMatched = false;
  for (const [pattern, name] of TITLE_PATTERNS) {
    if (pattern.test(title)) {
      fired.push(name);
      titleMatched = true;
    }
  }
  if (titleMatched) score += 0.75;

  // Checked even when the title has no intern word: a "University Recruiter"
  // that the source files under "Intern" is still a recruiter.
  if (STAFF_ROLE.test(title)) {
    fired.push('title:staff-role');
    if (titleMatched) score -= 0.75;
    // A staff role tagged "Intern" by the source is still a staff role.
    if (score > 0.4) score = 0.4;
  }

  if (signals.description) {
    let matches = 0;
    for (const [pattern, name] of DESCRIPTION_PATTERNS) {
      if (pattern.test(signals.description)) {
        fired.push(name);
        matches += 1;
      }
    }
    // Supporting evidence only: capped below the decision threshold.
    score += Math.min(matches * 0.1, 0.2);
  }

  const confidence = Math.max(0, Math.min(1, Math.round(score * 100) / 100));
  return { isInternship: confidence > 0.5, confidence, signals: fired };
}

/** Shorthand for `classifyInternship(...).isInternship`. */
export function isInternship(signals: InternshipSignals): boolean {
  return classifyInternship(signals).isInternship;
}
