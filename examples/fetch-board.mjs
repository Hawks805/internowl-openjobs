// Download one company's public job board and print its internships.
//   npm run build && node examples/fetch-board.mjs greenhouse <board-token>
//
// This makes a single request to the vendor's documented public endpoint.
// Space your requests out and identify your application in `userAgent`.
import { fetchBoard, processBatch, RateLimitError } from '../dist/index.js';

const [source = 'greenhouse', board] = process.argv.slice(2);
if (!board) {
  console.error('usage: node examples/fetch-board.mjs <greenhouse|lever|lever-eu|ashby> <board>');
  process.exit(2);
}

try {
  const payload = await fetchBoard(source, board, { userAgent: 'openjobs-example/0.1' });
  const { listings, stats } = processBatch({
    payload,
    source: source === 'lever-eu' ? 'lever' : source,
  });
  console.log(stats);
  for (const listing of listings.filter((item) => item.isInternship)) {
    console.log(
      `${listing.title} | ${listing.locations.map((location) => location.raw).join(' / ')} | ${listing.url}`,
    );
  }
} catch (error) {
  if (error instanceof RateLimitError) {
    console.error(
      `Rate limited. Retry after ${error.retryAfterSeconds ?? 'an unspecified number of'} seconds.`,
    );
  } else {
    console.error(error.message);
  }
  process.exit(3);
}
