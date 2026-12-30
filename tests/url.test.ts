import { describe, expect, it } from 'vitest';
import { isHttpUrl, normalizeUrl } from '../src/index.js';

describe('normalizeUrl', () => {
  it('lowercases the host and drops default ports, fragments and trailing slashes', () => {
    expect(normalizeUrl('HTTPS://Jobs.Example.COM:443/Roles/42/#apply')).toBe(
      'https://jobs.example.com/Roles/42',
    );
  });

  it('removes tracking parameters and sorts the rest', () => {
    expect(
      normalizeUrl('https://x.test/job?utm_source=a&id=7&gclid=1&b=2&UTM_Medium=email&fbclid=z'),
    ).toBe('https://x.test/job?b=2&id=7');
  });

  it('keeps gh_jid, which selects the job on embedded Greenhouse boards', () => {
    expect(normalizeUrl('https://careers.x.test/?gh_jid=123&gh_src=abc')).toBe(
      'https://careers.x.test/?gh_jid=123',
    );
  });

  it('makes equivalent links compare equal', () => {
    const a = normalizeUrl('https://x.test/jobs/1/?ref=li&utm_campaign=q4#top');
    const b = normalizeUrl('https://X.test//jobs/1?ref=li');
    expect(a).toBe(b);
  });

  it('honours stripParams and keepParams', () => {
    expect(normalizeUrl('https://x.test/j?ref=li&id=1', { stripParams: ['ref'] })).toBe(
      'https://x.test/j?id=1',
    );
    expect(
      normalizeUrl('https://x.test/j?utm_source=li&id=1', { keepParams: ['utm_source'] }),
    ).toBe('https://x.test/j?id=1&utm_source=li');
  });

  it('can upgrade to https and keep fragments', () => {
    expect(normalizeUrl('http://x.test/j', { forceHttps: true })).toBe('https://x.test/j');
    expect(normalizeUrl('https://x.test/j#/role/5', { stripFragment: false })).toBe(
      'https://x.test/j#/role/5',
    );
  });

  it('adds a scheme to bare host names and protocol-relative links', () => {
    expect(normalizeUrl('example.com/jobs/1')).toBe('https://example.com/jobs/1');
    expect(normalizeUrl('//example.com/jobs/1')).toBe('https://example.com/jobs/1');
  });

  it('preserves internationalized hosts and encoded paths', () => {
    expect(normalizeUrl('https://bücher.example/stellen/entwickler%20in')).toBe(
      'https://xn--bcher-kva.example/stellen/entwickler%20in',
    );
  });

  it.each([
    [''],
    ['   '],
    ['not a url'],
    ['javascript:alert(1)'],
    ['mailto:jobs@example.com'],
    ['ftp://example.com/file'],
    ['file:///etc/passwd'],
    ['https://'],
    ['https://user:secret@example.com/jobs'],
    ['/relative/path'],
    ['localhost'],
  ])('rejects %j', (input) => {
    expect(normalizeUrl(input)).toBeNull();
  });

  it('rejects non-strings', () => {
    for (const value of [null, undefined, 42, {}, []]) expect(normalizeUrl(value)).toBeNull();
  });
});

describe('isHttpUrl', () => {
  it('accepts only absolute http(s) URLs', () => {
    expect(isHttpUrl('https://x.test/a')).toBe(true);
    expect(isHttpUrl('http://x.test')).toBe(true);
    expect(isHttpUrl('x.test/a')).toBe(false);
    expect(isHttpUrl('javascript:void(0)')).toBe(false);
    expect(isHttpUrl(null)).toBe(false);
  });
});
