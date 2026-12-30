const NAMED_ENTITIES = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', '\u00a0'],
  ['ndash', '\u2013'],
  ['mdash', '\u2014'],
  ['hellip', '\u2026'],
  ['lsquo', '\u2018'],
  ['rsquo', '\u2019'],
  ['ldquo', '\u201c'],
  ['rdquo', '\u201d'],
  ['bull', '\u2022'],
  ['middot', '\u00b7'],
  ['copy', '\u00a9'],
  ['reg', '\u00ae'],
  ['trade', '\u2122'],
  ['deg', '\u00b0'],
  ['euro', '\u20ac'],
  ['pound', '\u00a3'],
  ['yen', '\u00a5'],
  ['cent', '\u00a2'],
  ['times', '\u00d7'],
  ['frac12', '\u00bd'],
  ['eacute', '\u00e9'],
  ['egrave', '\u00e8'],
  ['agrave', '\u00e0'],
  ['aacute', '\u00e1'],
  ['ccedil', '\u00e7'],
  ['uuml', '\u00fc'],
  ['ouml', '\u00f6'],
  ['auml', '\u00e4'],
  ['szlig', '\u00df'],
  ['ntilde', '\u00f1'],
  ['iacute', '\u00ed'],
  ['oacute', '\u00f3'],
  ['uacute', '\u00fa'],
  ['zwnj', ''],
  ['zwj', ''],
  ['shy', ''],
]);

function fromCodePoint(code: number, fallback: string): string {
  // Reject surrogates, out-of-range values and control characters other than
  // tab / newline / carriage return.
  if (!Number.isInteger(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
    return fallback;
  }
  if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) return '';
  return String.fromCodePoint(code);
}

/** Decodes named and numeric HTML entities. Unknown entities are left as-is. */
export function decodeEntities(input: string): string {
  return input.replace(
    /&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z][a-zA-Z0-9]{1,10});/g,
    (match, body: string) => {
      if (body.startsWith('#')) {
        const isHex = body[1] === 'x' || body[1] === 'X';
        const code = isHex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return fromCodePoint(code, match);
      }
      return NAMED_ENTITIES.get(body) ?? NAMED_ENTITIES.get(body.toLowerCase()) ?? match;
    },
  );
}

export interface CleanHtmlOptions {
  /** Prefix for list items. Default `- `. */
  bullet?: string;
  /** Truncate the result to this many characters. Default: no limit. */
  maxLength?: number;
}

/** Elements whose content is not part of the readable text. */
const DROPPED = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'svg',
  'head',
  'object',
  'embed',
  'title',
]);

/** Elements that start or end a paragraph. */
const BLOCK = new Set(
  (
    'p div section article header footer aside main nav h1 h2 h3 h4 h5 h6 ul ol table thead ' +
    'tbody tfoot tr blockquote pre figure figcaption dl dt dd hr form fieldset address details summary'
  ).split(' '),
);

/**
 * Everything else that counts as markup. A `<word>` that is not an HTML
 * element, such as `List<String>` or `<jobs@example.com>`, is text and is
 * left alone.
 */
const INLINE = new Set(
  (
    'a abbr b bdi bdo big body br button caption center cite code col colgroup data del dfn ' +
    'em font html i img input ins kbd label li link mark meta option picture q s samp select ' +
    'small source span strike strong sub sup td textarea th time tt u var video audio wbr'
  ).split(' '),
);

/** Elements that can contain themselves; their end is found by counting depth. */
const NESTABLE = new Set(['svg', 'object', 'template']);

/**
 * Work budget shared by every tag read from one document. A tag whose quote
 * never closes makes the quote-aware scan run to the end of the input; after
 * enough of those the scanner stops honouring quotes, which keeps the total
 * cost proportional to the input.
 */
interface ScanBudget {
  wasted: number;
  limit: number;
}

function newBudget(html: string): ScanBudget {
  return { wasted: 0, limit: html.length * 2 + 10_000 };
}

interface Tag {
  name: string;
  closing: boolean;
  /** Index just past the closing `>`. */
  end: number;
}

/**
 * Reads the tag that starts at `start` (which must be a `<`). Returns null
 * when what follows is not a recognized HTML tag, in which case the `<` is
 * ordinary text.
 */
function readTag(html: string, start: number, budget: ScanBudget): Tag | null {
  let cursor = start + 1;
  const closing = html[cursor] === '/';
  if (closing) cursor += 1;
  const nameStart = cursor;
  while (cursor < html.length && cursor - nameStart < 12 && /[a-zA-Z0-9]/.test(html[cursor]!)) {
    cursor += 1;
  }
  const name = html.slice(nameStart, cursor).toLowerCase();
  if (!DROPPED.has(name) && !BLOCK.has(name) && !INLINE.has(name)) return null;
  const after = html[cursor];
  if (after !== undefined && after !== '>' && after !== '/' && !/\s/.test(after)) return null;

  // Find the closing bracket, skipping over quoted attribute values so that
  // title="a>b" does not end the tag early.
  if (budget.wasted <= budget.limit) {
    const scanFrom = cursor;
    let quote = '';
    for (; cursor < html.length; cursor++) {
      const char = html[cursor]!;
      if (quote) {
        if (char === quote) quote = '';
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === '>') {
        return { name, closing, end: cursor + 1 };
      }
    }
    budget.wasted += cursor - scanFrom;
  }
  // An unterminated quote: fall back to the first bracket after the name.
  const plain = html.indexOf('>', nameStart);
  return plain === -1 ? null : { name, closing, end: plain + 1 };
}

/**
 * Removes markup in a single left-to-right pass. `onTag` says what to put in
 * place of each tag. Every character is visited a bounded number of times, so
 * the cost is linear in the input however it is constructed.
 */
function stripMarkup(html: string, onTag: (tag: Tag) => string): string {
  const lower = html.toLowerCase();
  // Remember closers that do not exist so each is searched for only once.
  const noCloser = new Set<string>();
  const lastBracket = html.lastIndexOf('>');
  const budget = newBudget(html);
  const parts: string[] = [];
  let position = 0;

  while (position < html.length) {
    const open = html.indexOf('<', position);
    if (open === -1) break;
    parts.push(html.slice(position, open));
    position = open;

    // Past the last `>` nothing can be a tag; the rest is text.
    if (open > lastBracket) break;

    if (html.startsWith('<!--', open)) {
      const close = html.indexOf('-->', open + 4);
      // An unterminated comment hides the rest of the document.
      position = close === -1 ? html.length : close + 3;
      continue;
    }
    if (html[open + 1] === '!' || html[open + 1] === '?') {
      position = html.indexOf('>', open + 2) + 1;
      continue;
    }

    const tag = readTag(html, open, budget);
    if (!tag) {
      parts.push('<');
      position = open + 1;
      continue;
    }

    if (DROPPED.has(tag.name) && !tag.closing) {
      const closer = `</${tag.name}`;
      let found = noCloser.has(tag.name) ? -1 : lower.indexOf(closer, tag.end);
      if (found !== -1 && NESTABLE.has(tag.name)) {
        // <svg><svg></svg>text</svg>: the element ends at its own closer, not
        // the first one. Both searches only ever move forward.
        const opener = `<${tag.name}`;
        let depth = 1;
        let cursor = tag.end;
        let nextOpen = lower.indexOf(opener, cursor);
        for (;;) {
          if (found < cursor) found = lower.indexOf(closer, cursor);
          if (found === -1) break;
          if (nextOpen !== -1 && nextOpen < cursor) nextOpen = lower.indexOf(opener, cursor);
          if (nextOpen !== -1 && nextOpen < found) {
            depth += 1;
            cursor = nextOpen + opener.length;
          } else {
            depth -= 1;
            cursor = found + closer.length;
            if (depth === 0) break;
          }
        }
      }
      if (found === -1) {
        noCloser.add(tag.name);
        // A browser treats an unclosed <script> or <style> as swallowing the
        // rest of the page. Do the same instead of leaking its body as text.
        if (tag.name === 'script' || tag.name === 'style') {
          position = html.length;
          break;
        }
        position = tag.end;
        continue;
      }
      const closeEnd = html.indexOf('>', found);
      position = closeEnd === -1 ? html.length : closeEnd + 1;
      parts.push(' ');
      continue;
    }

    parts.push(onTag(tag));
    position = tag.end;
  }
  if (position < html.length) parts.push(html.slice(position));
  return parts.join('');
}

/** Applies `stripMarkup` until removing tags no longer exposes new ones. */
function stripToFixpoint(html: string, onTag: (tag: Tag) => string): string {
  let current = html;
  // `<<b>script>` becomes `<script>` once the inner tag goes; a few more
  // passes remove what the first one uncovered.
  for (let pass = 0; pass < 4; pass++) {
    const next = stripMarkup(current, onTag);
    if (next === current) break;
    current = next;
  }
  return current;
}

/** True when the string is HTML whose markup has been entity-escaped (as Greenhouse `content` is). */
export function looksEscapedHtml(input: string): boolean {
  if (containsHtml(input)) return false;
  // Require an escaped closing tag or line break of a common element, so that
  // prose mentioning "the &lt;canvas&gt; element" is not mistaken for markup.
  return /&lt;(?:\/(?:p|div|ul|ol|li|span|strong|em|b|i|a|h[1-6]|table|tr|td)|br\s?\/?)&gt;/i.test(
    input,
  );
}

function tidyWhitespace(text: string): string {
  return text
    .replace(/\u200b|\u200c|\u200d|\u2060|\ufeff|\u00ad/g, '')
    .replace(/\r\n?|\u2028|\u2029/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n');
}

function truncate(text: string, maxLength: number | undefined): string {
  if (maxLength === undefined || text.length <= maxLength) return text;
  let end = Math.max(0, maxLength);
  // Do not cut a surrogate pair in half.
  const last = text.charCodeAt(end - 1);
  if (end > 0 && last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end).trimEnd();
}

/**
 * Converts an HTML fragment to readable plain text: scripts and styles are
 * dropped with their contents, block elements become blank lines, list items
 * become bullets, entities are decoded and whitespace is tidied.
 * Entity-escaped HTML is unescaped first. Plain text passes through with only
 * whitespace cleanup, and angle brackets that are not HTML tags are kept.
 *
 * The result is plain text, not safe HTML. If the source text contained
 * `&lt;b&gt;`, the result contains the characters `<b>`. Escape it before
 * inserting it into a page.
 */
export function cleanHtml(input: unknown, options: CleanHtmlOptions = {}): string {
  if (typeof input !== 'string' || input === '') return '';
  const bullet = options.bullet ?? '- ';
  const source = looksEscapedHtml(input) ? decodeEntities(input) : input;

  const stripped = stripToFixpoint(source, (tag) => {
    if (tag.name === 'br') return '\n';
    if (tag.name === 'li') return tag.closing ? '' : `\n${bullet}`;
    if (tag.name === 'td' || tag.name === 'th') return tag.closing ? ' ' : '';
    return BLOCK.has(tag.name) ? '\n\n' : '';
  });

  const marker = bullet.trim();
  let text = tidyWhitespace(decodeEntities(stripped));
  if (marker !== '') {
    // A bullet followed by an empty line happens when <li> wraps a <p>.
    const lines = text.split('\n');
    const joined: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] === marker) {
        let next = i + 1;
        while (next < lines.length && lines[next] === '') next += 1;
        if (next < lines.length) {
          joined.push(`${bullet}${lines[next]}`);
          i = next;
          continue;
        }
      }
      joined.push(lines[i]!);
    }
    text = joined.join('\n');
  }
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  return truncate(text, options.maxLength);
}

/**
 * Cleans a one-line field such as a title: markup removed, entities decoded,
 * whitespace collapsed to single spaces.
 */
export function cleanInlineText(input: string): string {
  const stripped = stripToFixpoint(input, () => ' ');
  return tidyWhitespace(decodeEntities(stripped)).replace(/\s+/g, ' ').trim();
}

/** True when the string contains something that is recognizably an HTML tag. */
export function containsHtml(input: string): boolean {
  const lastBracket = input.lastIndexOf('>');
  const budget = newBudget(input);
  let position = 0;
  for (;;) {
    const open = input.indexOf('<', position);
    if (open === -1 || open > lastBracket) return false;
    if (readTag(input, open, budget)) return true;
    position = open + 1;
  }
}
