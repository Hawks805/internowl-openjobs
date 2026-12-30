import { describe, expect, it } from 'vitest';
import { cleanHtml, containsHtml, decodeEntities } from '../src/index.js';

describe('decodeEntities', () => {
  it('decodes named, decimal and hexadecimal entities', () => {
    expect(decodeEntities('Tom &amp; Jerry &lt;3 &#39;quotes&#39; &#x2014; done')).toBe(
      "Tom & Jerry <3 'quotes' \u2014 done",
    );
  });

  it('leaves unknown entities and bare ampersands alone', () => {
    expect(decodeEntities('R&D &notanentity; AT&T')).toBe('R&D &notanentity; AT&T');
  });

  it('decodes astral code points and rejects invalid ones', () => {
    expect(decodeEntities('&#128640; &#x1F600;')).toBe('\u{1F680} \u{1F600}');
    expect(decodeEntities('&#xD800; &#1114112;')).toBe('&#xD800; &#1114112;');
    expect(decodeEntities('a&#0;b&#7;c')).toBe('abc');
  });
});

describe('cleanHtml', () => {
  it('returns an empty string for empty and non-string input', () => {
    expect(cleanHtml('')).toBe('');
    expect(cleanHtml(null)).toBe('');
    expect(cleanHtml(undefined)).toBe('');
    expect(cleanHtml(42)).toBe('');
    expect(cleanHtml({})).toBe('');
  });

  it('turns paragraphs and line breaks into newlines', () => {
    expect(cleanHtml('<p>First</p><p>Second<br>line</p>')).toBe('First\n\nSecond\nline');
  });

  it('turns list items into bullets on consecutive lines', () => {
    expect(cleanHtml('<h2>Skills</h2><ul><li>SQL</li><li>Python</li></ul><p>Thanks</p>')).toBe(
      'Skills\n\n- SQL\n- Python\n\nThanks',
    );
  });

  it('keeps the bullet on the same line when a list item wraps a paragraph', () => {
    expect(cleanHtml('<ul><li><p>One</p></li><li><p>Two</p></li></ul>')).toBe('- One\n\n- Two');
  });

  it('supports a custom bullet', () => {
    expect(cleanHtml('<ul><li>A</li><li>B</li></ul>', { bullet: '* ' })).toBe('* A\n* B');
  });

  it('drops scripts, styles, comments and their contents', () => {
    const html =
      '<style>p{color:red}</style><p>Visible</p><script>alert("x")</script><!-- hidden --><noscript>no</noscript>';
    expect(cleanHtml(html)).toBe('Visible');
  });

  it('does not leak the body of an unclosed script', () => {
    expect(cleanHtml('<p>Safe</p><script>steal(document.cookie)')).toBe('Safe');
  });

  it('unescapes entity-escaped HTML before cleaning, as Greenhouse content requires', () => {
    expect(cleanHtml('&lt;p&gt;Fish &amp;amp; chips&lt;/p&gt;&lt;p&gt;Daily&lt;/p&gt;')).toBe(
      'Fish & chips\n\nDaily',
    );
  });

  it('keeps comparison operators in plain text', () => {
    expect(cleanHtml('Requires x < 5 and y > 3')).toBe('Requires x < 5 and y > 3');
  });

  it('collapses whitespace, non-breaking and zero-width characters', () => {
    expect(cleanHtml('<p>  Lots&nbsp;&nbsp;of \t space\u200b </p>\n\n\n\n<p>Next</p>')).toBe(
      'Lots of space\n\nNext',
    );
  });

  it('preserves non-Latin text and emoji', () => {
    expect(cleanHtml('<p>ソフトウェアエンジニア</p><p>Développeur·se 🚀 — Zürich</p>')).toBe(
      'ソフトウェアエンジニア\n\nDéveloppeur·se 🚀 — Zürich',
    );
  });

  it('strips attributes that contain angle-bracket-free payloads', () => {
    expect(cleanHtml('<a href="https://x.test" onclick="evil()">Apply</a> now')).toBe('Apply now');
  });

  it('truncates to maxLength', () => {
    expect(cleanHtml('<p>abcdefghij</p>', { maxLength: 4 })).toBe('abcd');
  });

  it('separates table cells', () => {
    expect(cleanHtml('<table><tr><td>Pay</td><td>$20</td></tr></table>')).toBe('Pay $20');
  });
});

describe('containsHtml', () => {
  it('detects tags but not comparisons', () => {
    expect(containsHtml('<b>bold</b>')).toBe(true);
    expect(containsHtml('a < b > c')).toBe(false);
    expect(containsHtml('plain')).toBe(false);
  });
});
