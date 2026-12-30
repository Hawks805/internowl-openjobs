import { describe, expect, it } from 'vitest';
import {
  classifyEmploymentType,
  classifyInternship,
  classifyWorkplace,
  detectExpiration,
  isExpired,
  isInternship,
} from '../src/index.js';
import { NOW } from './helpers.js';

describe('classifyInternship', () => {
  it.each([
    ['Software Engineering Intern'],
    ['Software Engineer Internship - Summer 2027'],
    ['Interns, Finance'],
    ['Mechanical Engineering Co-op'],
    ['Coop Student, Supply Chain'],
    ['Apprentice Electrician'],
    ['Data Science Apprenticeship'],
    ['Summer Analyst, Investment Banking'],
    ['Summer Associate'],
    ['Working Student (m/f/d) Marketing'],
    ['Werkstudent Softwareentwicklung'],
    ['Praktikum im Bereich Controlling'],
    ['Stagiaire Développeur'],
    ['Industrial Placement, Chemistry'],
    ['Student Researcher'],
    ['INTERN - Hardware'],
  ])('recognizes %s', (title) => {
    expect(isInternship({ title })).toBe(true);
  });

  it.each([
    ['Software Engineer'],
    ['Internal Tools Engineer'],
    ['International Tax Manager'],
    ['Internist, Primary Care'],
    ['Senior Cooperative Banking Analyst'],
    ['Internship Program Manager'],
    ['Intern Program Coordinator'],
    ['University Recruiter'],
    ['Manager of Internships'],
    ['Director for Apprenticeships'],
    ['Early Careers Lead'],
    ['Late Stage Investor'],
    ['Chicken Coop Builder'],
    [''],
  ])('does not flag %j', (title) => {
    expect(isInternship({ title })).toBe(false);
  });

  it('trusts the source employment type', () => {
    for (const hint of ['Intern', 'INTERN', 'Internship', 'internship (paid)']) {
      expect(isInternship({ title: 'Analyst', employmentHint: hint })).toBe(true);
    }
  });

  it('does not let the description decide alone', () => {
    const description =
      'You are currently enrolled in a bachelor degree. Expected graduation 2028. This 12-week internship includes a return offer.';
    const result = classifyInternship({ title: 'Software Engineer', description });
    expect(result.isInternship).toBe(false);
    expect(result.confidence).toBeLessThanOrEqual(0.2);
    expect(result.signals.length).toBeGreaterThan(1);
  });

  it('raises confidence when title and description agree', () => {
    const alone = classifyInternship({ title: 'Design Intern' });
    const supported = classifyInternship({
      title: 'Design Intern',
      description: 'You are pursuing a degree and graduating in 2028.',
    });
    expect(supported.confidence).toBeGreaterThan(alone.confidence);
    expect(supported.isInternship).toBe(true);
  });

  it('keeps staff roles out even when the source tags them as intern', () => {
    const result = classifyInternship({
      title: 'Internship Program Manager',
      employmentHint: 'Intern',
    });
    expect(result.isInternship).toBe(false);
    expect(result.signals).toContain('title:staff-role');
  });

  it('reports which rules fired', () => {
    expect(
      classifyInternship({ title: 'Engineering Co-op', employmentHint: 'Intern' }).signals,
    ).toEqual(['employment-type', 'title:co-op']);
  });

  it('handles missing input', () => {
    expect(classifyInternship({})).toEqual({ isInternship: false, confidence: 0, signals: [] });
    expect(classifyInternship({ title: null, employmentHint: 42 }).isInternship).toBe(false);
  });
});

describe('classifyEmploymentType', () => {
  it.each([
    ['FULL_TIME', 'full_time'],
    ['FullTime', 'full_time'],
    ['Full-time', 'full_time'],
    ['Regular Full Time (Salary)', 'full_time'],
    ['Permanent', 'full_time'],
    ['PART_TIME', 'part_time'],
    ['PartTime', 'part_time'],
    ['Part time', 'part_time'],
    ['CONTRACTOR', 'contract'],
    ['Contract', 'contract'],
    ['Freelance', 'contract'],
    ['TEMPORARY', 'temporary'],
    ['Temp', 'temporary'],
    ['Seasonal', 'temporary'],
    ['INTERN', 'internship'],
    ['Intern', 'internship'],
    ['Internship', 'internship'],
    ['VOLUNTEER', 'volunteer'],
    ['PER_DIEM', 'per_diem'],
    ['Per Diem', 'per_diem'],
    ['OTHER', 'other'],
  ])('maps hint %s to %s', (hint, expected) => {
    expect(classifyEmploymentType({ hint, title: 'Analyst' })).toBe(expected);
  });

  it('picks the most specific of several values', () => {
    expect(classifyEmploymentType({ hint: ['FULL_TIME', 'CONTRACTOR'], title: 'Analyst' })).toBe(
      'contract',
    );
    expect(classifyEmploymentType({ hint: ['FULL_TIME', 'INTERN'], title: 'Analyst' })).toBe(
      'internship',
    );
    expect(classifyEmploymentType({ hint: 'Full-time, Temporary', title: 'Analyst' })).toBe(
      'temporary',
    );
  });

  it('falls back to the title', () => {
    expect(classifyEmploymentType({ title: 'Barista (Part-Time)' })).toBe('part_time');
    expect(classifyEmploymentType({ title: 'Recruiter (Contract)' })).toBe('contract');
    expect(classifyEmploymentType({ title: 'Data Analyst - 6 Month Contract' })).toBe('contract');
    expect(classifyEmploymentType({ title: 'Line Cook | Temporary' })).toBe('temporary');
    expect(classifyEmploymentType({ title: 'Volunteer Tutor' })).toBe('volunteer');
    expect(classifyEmploymentType({ title: 'Seasonal Warehouse Worker' })).toBe('temporary');
    expect(classifyEmploymentType({ title: 'Marketing Intern' })).toBe('internship');
    expect(classifyEmploymentType({ title: 'Nurse - Full Time' })).toBe('full_time');
  });

  it.each([
    'Senior Consultant',
    'Solutions Consultant',
    'Lactation Consultant',
    'Contract Specialist',
    'Contract Attorney',
    'General Contractor Sales Rep',
    'Short-Term Disability Claims Specialist',
    'Temporary Works Engineer',
    'Unpaid Leave Administrator',
    'Volunteer Coordinator',
  ])('does not read the subject of %j as its employment type', (title) => {
    expect(classifyEmploymentType({ title })).toBe('unknown');
  });

  it('does not over-read weak title words', () => {
    expect(classifyEmploymentType({ title: 'Regular Expression Engineer' })).toBe('unknown');
    expect(classifyEmploymentType({ title: 'Software Engineer' })).toBe('unknown');
  });

  it('does not call an intern-program staff role an internship', () => {
    expect(classifyEmploymentType({ hint: 'Full-time', title: 'Internship Program Manager' })).toBe(
      'full_time',
    );
    expect(classifyEmploymentType({ hint: 'Intern', title: 'Internship Program Manager' })).toBe(
      'unknown',
    );
  });

  it('handles missing and unrecognized input', () => {
    expect(classifyEmploymentType({})).toBe('unknown');
    expect(classifyEmploymentType({ hint: 'Tuesday', title: null })).toBe('unknown');
    expect(classifyEmploymentType({ hint: 7 })).toBe('unknown');
  });
});

describe('classifyWorkplace', () => {
  it.each([
    ['remote', 'remote'],
    ['Remote', 'remote'],
    ['TELECOMMUTE', 'remote'],
    ['hybrid', 'hybrid'],
    ['Hybrid', 'hybrid'],
    ['on-site', 'onsite'],
    ['onsite', 'onsite'],
    ['OnSite', 'onsite'],
    ['In-Office', 'onsite'],
  ])('maps hint %s to %s', (hint, expected) => {
    expect(classifyWorkplace({ hint })).toBe(expected);
  });

  it('ignores an unspecified hint', () => {
    expect(classifyWorkplace({ hint: 'unspecified' })).toBe('unknown');
  });

  it.each([
    ['Remote', 'remote'],
    ['Remote - United States', 'remote'],
    ['Austin, TX (Remote)', 'remote'],
    ['Work from home', 'remote'],
    ['Hybrid - New York, NY', 'hybrid'],
    ['London (Hybrid)', 'hybrid'],
    ['On-site, Denver, CO', 'onsite'],
    ['In-Office | Chicago', 'onsite'],
    ['Austin, TX', 'unknown'],
  ])('reads location %s as %s', (location, expected) => {
    expect(classifyWorkplace({ location })).toBe(expected);
  });

  it('reads the title too', () => {
    expect(classifyWorkplace({ title: 'Support Agent (Remote)', location: 'Canada' })).toBe(
      'remote',
    );
  });

  it('prefers hybrid when both words appear', () => {
    expect(classifyWorkplace({ location: 'Hybrid / Remote - Boston' })).toBe('hybrid');
  });

  it('respects negation', () => {
    expect(classifyWorkplace({ title: 'Analyst (not remote)' })).toBe('unknown');
    expect(classifyWorkplace({ title: 'Analyst - on-site, non-remote' })).toBe('onsite');
  });

  it('treats a remote flag as remote unless the text says hybrid', () => {
    expect(classifyWorkplace({ remote: true, location: 'Berlin' })).toBe('remote');
    expect(classifyWorkplace({ remote: true, location: 'Berlin (Hybrid)' })).toBe('hybrid');
  });

  it('treats an explicit non-remote flag with a location as onsite', () => {
    expect(classifyWorkplace({ remote: false, location: 'Berlin' })).toBe('onsite');
    expect(classifyWorkplace({ remote: false })).toBe('unknown');
  });

  it('needs an explicit statement in the description', () => {
    expect(classifyWorkplace({ description: 'This role is fully remote within the US.' })).toBe(
      'remote',
    );
    expect(classifyWorkplace({ description: 'We are a remote-first company.' })).toBe('remote');
    expect(classifyWorkplace({ description: 'Expect three days per week in the office.' })).toBe(
      'hybrid',
    );
    expect(classifyWorkplace({ description: 'This is a hybrid role based in Leeds.' })).toBe(
      'hybrid',
    );
    expect(
      classifyWorkplace({ description: 'This position is on-site in our Reno warehouse.' }),
    ).toBe('onsite');
    expect(
      classifyWorkplace({ description: 'You will support remote customers and remote sensors.' }),
    ).toBe('unknown');
    expect(
      classifyWorkplace({
        description: 'This is not a remote position. Fully remote is unavailable.',
      }),
    ).toBe('unknown');
  });

  it('can skip the description', () => {
    expect(
      classifyWorkplace({ description: 'This role is fully remote.' }, { scanDescription: false }),
    ).toBe('unknown');
  });

  it('can assume onsite for located listings', () => {
    expect(classifyWorkplace({ location: 'Austin, TX' }, { assumeOnsiteWhenLocated: true })).toBe(
      'onsite',
    );
    expect(classifyWorkplace({ location: '' }, { assumeOnsiteWhenLocated: true })).toBe('unknown');
  });

  it('lets the source hint win over text', () => {
    expect(classifyWorkplace({ hint: 'on-site', location: 'Remote' })).toBe('onsite');
  });
});

describe('detectExpiration', () => {
  it('uses an explicit date and treats date-only values as end of day', () => {
    expect(detectExpiration({ explicit: '2027-02-28' }, { now: NOW })).toEqual({
      expiresAt: '2027-02-28T23:59:59.000Z',
      isExpired: false,
      basis: 'explicit',
    });
    expect(detectExpiration({ explicit: '2027-02-28T17:00:00Z' }, { now: NOW }).expiresAt).toBe(
      '2027-02-28T17:00:00.000Z',
    );
  });

  it('marks past dates as expired', () => {
    expect(detectExpiration({ explicit: '2026-06-01' }, { now: NOW }).isExpired).toBe(true);
  });

  it('does not expire a listing on its last day', () => {
    const lastDay = new Date('2026-12-30T22:00:00Z');
    expect(detectExpiration({ explicit: '2026-12-30' }, { now: lastDay }).isExpired).toBe(false);
  });

  it.each([
    ['Apply by January 15, 2027.', '2027-01-15'],
    ['Please apply before 3 February 2027', '2027-02-03'],
    ['Applications close on 2027-03-01.', '2027-03-01'],
    ['Applications are due by 03/15/2027', '2027-03-15'],
    ['Application deadline: Feb 1, 2027', '2027-02-01'],
    ['The deadline to apply is March 5th, 2027', '2027-03-05'],
    ['Closing date: 20.01.2027', '2027-01-20'],
    ['This posting closes on Friday, January 22, 2027', '2027-01-22'],
    ['Open until 31 January 2027 or until filled', '2027-01-31'],
    ['Applications accepted through April 2, 2027', '2027-04-02'],
    ['Applications will close 14 Jan 2027', '2027-01-14'],
  ])('finds the deadline in %j', (text, day) => {
    const result = detectExpiration({ text }, { now: NOW });
    expect(result.basis).toBe('text');
    expect(result.expiresAt).toBe(`${day}T23:59:59.000Z`);
  });

  it('resolves a deadline without a year to the next such date after posting', () => {
    expect(
      detectExpiration(
        { text: 'Apply by March 15', postedAt: '2026-12-10T00:00:00Z' },
        { now: NOW },
      ).expiresAt,
    ).toBe('2027-03-15T23:59:59.000Z');
    expect(
      detectExpiration(
        { text: 'Apply by December 20', postedAt: '2026-12-10T00:00:00Z' },
        { now: NOW },
      ).expiresAt,
    ).toBe('2026-12-20T23:59:59.000Z');
  });

  it('ignores dates that are not deadlines', () => {
    for (const text of [
      'Founded on January 15, 2019, we build robots.',
      'The internship starts June 1, 2027.',
      'Apply by sending us your portfolio.',
      'Deadline-driven environment.',
      '',
    ]) {
      expect(detectExpiration({ text }, { now: NOW })).toEqual({
        expiresAt: null,
        isExpired: false,
        basis: null,
      });
    }
  });

  it('prefers the explicit date over the text', () => {
    const result = detectExpiration(
      { explicit: '2027-05-01', text: 'Apply by January 15, 2027' },
      { now: NOW },
    );
    expect(result.basis).toBe('explicit');
  });

  it('falls back to text when the explicit value is unusable', () => {
    expect(
      detectExpiration({ explicit: 'soon', text: 'Apply by January 15, 2027' }, { now: NOW }).basis,
    ).toBe('text');
  });

  it('applies a time-to-live only when asked and only with a posting date', () => {
    expect(
      detectExpiration({ postedAt: '2026-12-01T00:00:00Z' }, { now: NOW, defaultTtlDays: 60 }),
    ).toEqual({
      expiresAt: '2027-01-30T00:00:00.000Z',
      isExpired: false,
      basis: 'ttl',
    });
    expect(
      detectExpiration({ postedAt: '2026-09-01T00:00:00Z' }, { now: NOW, defaultTtlDays: 60 })
        .isExpired,
    ).toBe(true);
    expect(detectExpiration({}, { now: NOW, defaultTtlDays: 60 }).expiresAt).toBeNull();
    expect(
      detectExpiration({ postedAt: '2026-12-01T00:00:00Z' }, { now: NOW }).expiresAt,
    ).toBeNull();
  });

  it('reads day-first slash dates when asked', () => {
    expect(
      detectExpiration({ text: 'Closing date: 05/02/2027' }, { now: NOW, dayFirst: true })
        .expiresAt,
    ).toBe('2027-02-05T23:59:59.000Z');
  });
});

describe('isExpired', () => {
  it('compares against now', () => {
    expect(isExpired({ expiresAt: '2026-01-01T00:00:00.000Z' }, NOW)).toBe(true);
    expect(isExpired({ expiresAt: '2027-01-01T00:00:00.000Z' }, NOW)).toBe(false);
    expect(isExpired({ expiresAt: null }, NOW)).toBe(false);
    expect(isExpired({ expiresAt: '2000-01-01T00:00:00.000Z' })).toBe(true);
  });
});
