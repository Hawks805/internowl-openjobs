// Measures pipeline throughput on synthetic data. Run `npm run build` first.
//   node bench/run.mjs [listings]
import {
  dedupeListings,
  parseSalary,
  parseLocation,
  processBatch,
  toCsv,
  toJson,
} from '../dist/index.js';

const count = Number(process.argv[2] ?? 10_000);

// A small deterministic generator so every run sees the same data.
let seed = 42;
const random = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = (items) => items[Math.floor(random() * items.length)];

const ROLES = [
  'Software Engineer',
  'Data Analyst',
  'Product Manager',
  'Mechanical Engineer',
  'Account Executive',
  'Designer',
  'Recruiter',
  'Technician',
];
const LEVELS = ['', 'Senior ', 'Staff ', 'Junior ', 'Lead '];
const SUFFIXES = ['', ' Intern', ', Platform', ' (Remote)', ' II', ', Growth'];
const PLACES = [
  'Austin, TX',
  'New York, NY',
  'Toronto, ON',
  'London, UK',
  'Berlin, Germany',
  'Remote - United States',
  'San Francisco, CA',
  'Denver, CO',
];
const SALARIES = [
  '$50,000 - $70,000',
  '$25/hr',
  '€60k–75k per year',
  '£32,000 p.a.',
  'Up to $120,000',
  '',
];
const PARAGRAPH =
  '<p>Join a team that ships carefully tested software.</p><ul><li>Build features end to end</li><li>Review code</li><li>Write documentation</li></ul><p>We offer a 401(k) match. This is a hybrid role. Apply by March 15.</p>';

const companies = Array.from(
  { length: Math.max(1, Math.round(count / 40)) },
  (_, index) => `Company ${index}`,
);
const records = Array.from({ length: count }, (_, index) => ({
  id: index,
  // The squad name makes every generated role distinct, so the only
  // duplicates in the data are the reposts planted below.
  title: `${pick(LEVELS)}${pick(ROLES)}${pick(SUFFIXES)}, Squad ${index.toString(36).toUpperCase()}`,
  company: pick(companies),
  location: pick(PLACES),
  salary: pick(SALARIES),
  description: PARAGRAPH.repeat(1 + Math.floor(random() * 4)),
  url: `https://jobs.example.test/${index}?utm_source=bench`,
  date_posted: '2026-12-01',
}));
// One listing in ten is repeated under a new id and URL, as reposts are.
const reposts = records
  .filter((_, index) => index % 10 === 0)
  .map((record, index) => ({ ...record, id: `r${index}`, url: `${record.url}&repost=1` }));
const payload = [...records, ...reposts];

function time(label, fn, items) {
  const runs = [];
  let result;
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    result = fn();
    runs.push(performance.now() - start);
  }
  runs.sort((a, b) => a - b);
  const median = runs[2];
  const rate = Math.round((items / median) * 1000).toLocaleString('en-US');
  console.log(
    `${label.padEnd(34)} ${median.toFixed(1).padStart(8)} ms   ${rate.padStart(11)} items/s`,
  );
  return result;
}

console.log(
  `node ${process.version} on ${process.platform}/${process.arch}; ${payload.length.toLocaleString('en-US')} listings; median of 5 runs\n`,
);
const now = new Date('2026-12-30T00:00:00Z');
const batch = time(
  'full pipeline (processBatch)',
  () => processBatch({ payload, source: 'generic' }, { now }),
  payload.length,
);
const parsed = time(
  'parse + normalize only',
  () => processBatch({ payload, source: 'generic' }, { now, dedupe: false, validate: false }),
  payload.length,
);
time('dedupe only', () => dedupeListings(parsed.listings), parsed.listings.length);
time('export CSV', () => toCsv(batch.listings), batch.listings.length);
time('export JSON', () => toJson(batch.listings), batch.listings.length);
time('parseSalary', () => payload.forEach((record) => parseSalary(record.salary)), payload.length);
time(
  'parseLocation',
  () => payload.forEach((record) => parseLocation(record.location)),
  payload.length,
);
console.log(
  `\nduplicates removed: ${batch.stats.duplicatesRemoved} of ${reposts.length} planted reposts`,
);
