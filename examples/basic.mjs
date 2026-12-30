// Run the whole pipeline over a mixed batch of payloads.
//   npm run build && node examples/basic.mjs
import { readFileSync } from 'node:fs';
import { processBatch, toCsv } from '../dist/index.js';

const read = (name) => readFileSync(new URL(`../tests/fixtures/${name}`, import.meta.url), 'utf8');

const result = processBatch([
  { payload: read('greenhouse.json'), label: 'greenhouse' },
  { payload: read('lever.json'), label: 'lever' },
  { payload: read('ashby.json'), label: 'ashby' },
  { payload: read('schema-org.html'), label: 'career page' },
]);

console.log(result.stats);
console.log(
  toCsv(result.listings, {
    columns: [
      'source',
      'title',
      'company',
      'city',
      'workplace_type',
      'salary_min',
      'salary_max',
      'salary_period',
    ],
  }),
);

const internships = result.listings.filter((listing) => listing.isInternship);
console.log(
  `${internships.length} internships:`,
  internships.map((listing) => listing.title),
);
