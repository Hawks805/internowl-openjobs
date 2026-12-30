export interface UrlOptions {
  /** Extra query parameters to remove, in addition to the built-in tracking list. */
  stripParams?: string[];
  /** Query parameters to keep even if they are on the tracking list. */
  keepParams?: string[];
  /** Rewrite `http:` to `https:`. Default false. */
  forceHttps?: boolean;
  /**
   * Remove the fragment (`#...`). Default true, except that fragments used
   * for routing (`#/jobs/1`, `#!/jobs/1`) are always kept, because they
   * select the page.
   */
  stripFragment?: boolean;
}

/**
 * Parameters that identify where a click came from, not which page it is.
 * `gh_jid` is deliberately absent: it selects the job on Greenhouse-embedded
 * career pages.
 */
const TRACKING_PARAMS = new Set([
  'gclid',
  'gbraid',
  'wbraid',
  'dclid',
  'fbclid',
  'msclkid',
  'twclid',
  'li_fat_id',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'hsctatracking',
  'gh_src',
  'lever-source',
  'lever-origin',
  'ashby_source',
  'trk',
  'trackingid',
  'refid',
]);

function isTracking(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith('utm_') || TRACKING_PARAMS.has(lower);
}

/**
 * Returns a canonical form of an http(s) URL so that the same page reached
 * through different links compares equal: host lowercased, default port,
 * fragment and tracking parameters removed, remaining parameters sorted,
 * duplicate and trailing slashes collapsed. Returns null when the input is not
 * a usable http(s) URL.
 */
export function normalizeUrl(input: unknown, options: UrlOptions = {}): string | null {
  if (typeof input !== 'string') return null;
  let text = input.trim();
  if (text === '' || /\s/.test(text)) return null;

  if (text.startsWith('//')) text = `https:${text}`;
  // "example.com:8080/jobs" has a port, not a scheme.
  else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d{1,5}(?:[/?#]|$))/.test(text)) {
    // Bare "example.com/jobs/1": accept only if it looks like a host name.
    if (
      !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d+)?([/?#]|$)/i.test(
        text,
      )
    ) {
      return null;
    }
    text = `https://${text}`;
  }

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.hostname === '' || url.username !== '' || url.password !== '') return null;

  if (options.forceHttps) url.protocol = 'https:';
  if (options.stripFragment !== false && !/^#[/!]/.test(url.hash)) url.hash = '';
  url.hostname = url.hostname.replace(/\.$/, '');

  const keep = new Set((options.keepParams ?? []).map((name) => name.toLowerCase()));
  const strip = new Set((options.stripParams ?? []).map((name) => name.toLowerCase()));
  const params = [...url.searchParams.entries()].filter(([name]) => {
    const lower = name.toLowerCase();
    if (keep.has(lower)) return true;
    return !strip.has(lower) && !isTracking(name);
  });
  params.sort(([a, av], [b, bv]) => (a === b ? compare(av, bv) : compare(a, b)));
  url.search = '';
  for (const [name, value] of params) url.searchParams.append(name, value);

  let path = url.pathname.replace(/\/{2,}/g, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  url.pathname = path;

  return url.toString();
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when the value is an absolute http(s) URL. */
export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
  } catch {
    return false;
  }
}
