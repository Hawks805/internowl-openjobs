import type { ProcessingOptions } from '../options.js';
import type { ListingDraft, LocationInput, SalaryInput } from '../types.js';
import { asString, isRecord } from '../utils/text.js';
import type { ParseResult } from './shared.js';
import { collectListings, readJson, unwrapRecords } from './shared.js';

/** The fields a generic record can be mapped onto. */
export type GenericField =
  | 'id'
  | 'title'
  | 'company'
  | 'department'
  | 'team'
  | 'location'
  | 'city'
  | 'region'
  | 'country'
  | 'description'
  | 'url'
  | 'applyUrl'
  | 'postedAt'
  | 'updatedAt'
  | 'expiresAt'
  | 'salary'
  | 'salaryMin'
  | 'salaryMax'
  | 'salaryCurrency'
  | 'salaryPeriod'
  | 'employmentType'
  | 'workplaceType'
  | 'remote';

export interface GenericOptions extends ProcessingOptions {
  /**
   * Where to find each field in your records, as a key or dot path
   * (`'job.title'`), or a list of them tried in order. Fields you leave out
   * fall back to the built-in aliases.
   */
  fieldMap?: Partial<Record<GenericField, string | string[]>>;
}

/** Built-in aliases, compared after lowercasing and removing `_`, `-` and spaces. */
const ALIASES: Record<GenericField, string[]> = {
  id: ['id', 'jobid', 'externalid', 'requisitionid', 'reqid', 'postingid', 'uuid', 'guid'],
  title: ['title', 'jobtitle', 'position', 'positiontitle', 'role', 'name', 'text'],
  company: ['company', 'companyname', 'employer', 'employername', 'organization', 'organisation', 'hiringorganization'],
  department: ['department', 'departmentname', 'division', 'category'],
  team: ['team', 'teamname'],
  location: ['location', 'locations', 'joblocation', 'office', 'offices', 'place', 'address'],
  city: ['city', 'town', 'locality', 'addresslocality'],
  region: ['state', 'region', 'province', 'addressregion'],
  country: ['country', 'countrycode', 'addresscountry'],
  description: ['description', 'descriptionhtml', 'jobdescription', 'content', 'body', 'details', 'summary', 'descriptionplain', 'descriptiontext'],
  url: ['url', 'link', 'joburl', 'absoluteurl', 'hostedurl', 'href', 'permalink'],
  applyUrl: ['applyurl', 'applicationurl', 'applylink'],
  postedAt: ['postedat', 'dateposted', 'posted', 'posteddate', 'publishedat', 'publisheddate', 'createdat', 'firstpublished', 'date'],
  updatedAt: ['updatedat', 'lastupdated', 'modifiedat', 'dateupdated'],
  expiresAt: ['expiresat', 'expirationdate', 'expirydate', 'validthrough', 'deadline', 'closingdate', 'applicationdeadline', 'closesat'],
  salary: ['salary', 'salaryrange', 'compensation', 'pay', 'payrange', 'wage', 'basesalary'],
  salaryMin: ['salarymin', 'minsalary', 'salaryfrom', 'minimumsalary', 'paymin', 'compensationmin'],
  salaryMax: ['salarymax', 'maxsalary', 'salaryto', 'maximumsalary', 'paymax', 'compensationmax'],
  salaryCurrency: ['salarycurrency', 'currency', 'currencycode', 'paycurrency'],
  salaryPeriod: ['salaryperiod', 'salaryinterval', 'payperiod', 'interval', 'salaryunit', 'unittext', 'payfrequency'],
  employmentType: ['employmenttype', 'jobtype', 'type', 'commitment', 'contracttype', 'schedule'],
  workplaceType: ['workplacetype', 'workplace', 'workmodel', 'locationtype', 'joblocationtype', 'workarrangement'],
  remote: ['remote', 'isremote', 'remoteok'],
}; // prettier-ignore

function foldKey(key: string): string {
  return key.toLowerCase().replace(/[_\-\s]/g, '');
}

function getPath(record: Record<string, unknown>, path: string): unknown {
  let current: unknown = record;
  for (const segment of path.split('.')) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

function present(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

function locationEntries(value: unknown): Array<string | LocationInput> {
  if (Array.isArray(value)) return value.flatMap((item) => locationEntries(item));
  if (typeof value === 'string') return value.trim() === '' ? [] : [value];
  if (isRecord(value)) {
    const city = asString(value.city ?? value.locality ?? value.addressLocality) ?? undefined;
    const region =
      asString(value.state ?? value.region ?? value.province ?? value.addressRegion) ?? undefined;
    const country =
      asString(value.country ?? value.countryCode ?? value.addressCountry) ?? undefined;
    if (city || region || country) return [{ city, region, country }];
    const name = asString(value.name ?? value.label ?? value.text);
    return name ? [name] : [];
  }
  return [];
}

function salaryValue(value: unknown): SalaryInput | string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return { min: value, max: value };
  if (isRecord(value)) {
    return {
      min: value.min ?? value.minimum ?? value.from ?? value.minValue,
      max: value.max ?? value.maximum ?? value.to ?? value.maxValue,
      currency: value.currency ?? value.currencyCode,
      period: value.period ?? value.interval ?? value.unit ?? value.unitText,
    };
  }
  return null;
}

function toBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    if (/^(?:true|yes|y|1)$/i.test(value.trim())) return true;
    if (/^(?:false|no|n|0)$/i.test(value.trim())) return false;
  }
  return undefined;
}

function toDraft(record: Record<string, unknown>, options: GenericOptions): ListingDraft {
  const folded = new Map<string, unknown>();
  for (const [key, value] of Object.entries(record)) {
    const name = foldKey(key);
    if (!folded.has(name)) folded.set(name, value);
  }

  const pick = (field: GenericField): unknown => {
    const mapped = options.fieldMap?.[field];
    if (mapped !== undefined) {
      for (const path of Array.isArray(mapped) ? mapped : [mapped]) {
        const value = getPath(record, path);
        if (present(value)) return value;
      }
      return undefined;
    }
    for (const alias of ALIASES[field]) {
      const value = folded.get(alias);
      if (present(value)) return value;
    }
    return undefined;
  };

  const locations = locationEntries(pick('location'));
  if (locations.length === 0) {
    const city = asString(pick('city')) ?? undefined;
    const region = asString(pick('region')) ?? undefined;
    const country = asString(pick('country')) ?? undefined;
    if (city || region || country) locations.push({ city, region, country });
  }

  let salary = salaryValue(pick('salary'));
  if (salary === null && (present(pick('salaryMin')) || present(pick('salaryMax')))) {
    salary = {
      min: pick('salaryMin'),
      max: pick('salaryMax'),
      currency: pick('salaryCurrency'),
      period: pick('salaryPeriod'),
    };
  } else if (isRecord(salary)) {
    salary.currency ??= pick('salaryCurrency');
    salary.period ??= pick('salaryPeriod');
  }

  const company = pick('company');
  const description = pick('description');
  const workplace = pick('workplaceType');

  return {
    source: 'generic',
    sourceId: pick('id'),
    title: pick('title'),
    company: isRecord(company) ? company.name : company,
    department: pick('department'),
    team: pick('team'),
    locations,
    countryHint: locations.length > 0 ? pick('country') : undefined,
    workplaceHint: workplace,
    remote: toBoolean(pick('remote')),
    employmentHint: pick('employmentType'),
    salary,
    descriptionHtml: description,
    url: pick('url'),
    applyUrl: pick('applyUrl'),
    postedAt: pick('postedAt'),
    updatedAt: pick('updatedAt'),
    expiresAt: pick('expiresAt'),
  };
}

/**
 * Normalizes job records that do not come from a supported ATS: a CSV export
 * turned into objects, an in-house feed, a scraped table. Field names are
 * matched against common aliases (`job_title`, `companyName`, `date_posted`...)
 * regardless of case and separators; use `fieldMap` for anything unusual.
 *
 * Accepts an array of records, a wrapper object (`jobs`, `data`, `results`,
 * `items`, `listings`, `postings`), a single record, or a JSON string.
 */
export function parseGeneric(payload: unknown, options: GenericOptions = {}): ParseResult {
  const records = unwrapRecords(readJson(payload, 'generic'), 'generic', [
    'jobs',
    'data',
    'results',
    'items',
    'listings',
    'postings',
    'records',
  ]);
  return collectListings('generic', records, (record) => toDraft(record, options), options);
}
