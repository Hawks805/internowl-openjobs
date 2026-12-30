// Normalize records from an in-house feed whose field names are unusual.
//   npm run build && node examples/custom-feed.mjs
import { parseGeneric, validateListing } from '../dist/index.js';

const feed = [
  {
    ref: 'K-204',
    headline: 'Line Cook',
    employer: { label: 'Corner Bistro' },
    where: 'Madison, WI',
    pay: '$19 - $23 per hour',
    posted: '12/01/2026',
  },
  { ref: 'K-205', headline: '', employer: { label: 'Corner Bistro' }, where: 'Madison, WI' },
];

const { listings, errors } = parseGeneric(feed, {
  fieldMap: {
    id: 'ref',
    title: 'headline',
    company: 'employer.label',
    location: 'where',
    salary: 'pay',
    postedAt: 'posted',
  },
});

for (const listing of listings) {
  const { valid, issues } = validateListing(listing, { requiredFields: ['title'] });
  console.log(
    listing.id,
    valid ? 'ok' : 'invalid',
    issues.map((issue) => issue.code),
  );
}
console.log('parse errors:', errors.length);
