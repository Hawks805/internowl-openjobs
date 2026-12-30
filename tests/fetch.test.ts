import { describe, expect, it, vi } from 'vitest';
import {
  buildBoardUrl,
  fetchBoard,
  FetchError,
  InputError,
  isOpenJobsError,
  OpenJobsError,
  ParseError,
  RateLimitError,
} from '../src/index.js';

function respond(body: unknown, init: ResponseInit = {}): typeof fetch {
  return vi.fn(
    async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), init),
  ) as unknown as typeof fetch;
}

describe('buildBoardUrl', () => {
  it('builds the documented public endpoints', () => {
    expect(buildBoardUrl('greenhouse', 'acme')).toBe(
      'https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true&pay_transparency=true',
    );
    expect(buildBoardUrl('lever', 'acme')).toBe('https://api.lever.co/v0/postings/acme?mode=json');
    expect(buildBoardUrl('lever-eu', 'acme')).toBe(
      'https://api.eu.lever.co/v0/postings/acme?mode=json',
    );
    expect(buildBoardUrl('ashby', 'Acme.Co_1-x')).toBe(
      'https://api.ashbyhq.com/posting-api/job-board/Acme.Co_1-x?includeCompensation=true',
    );
  });

  it.each([
    [''],
    ['../admin'],
    ['acme/jobs'],
    ['acme?x=1'],
    ['acme#frag'],
    ['a b'],
    ['.hidden'],
    ['x'.repeat(101)],
    ['acme%2F'],
  ])('rejects the board name %j', (board) => {
    expect(() => buildBoardUrl('greenhouse', board)).toThrow(InputError);
  });

  it('rejects non-string boards and unknown sources', () => {
    expect(() => buildBoardUrl('greenhouse', 42 as never)).toThrow(InputError);
    expect(() => buildBoardUrl('workday' as never, 'acme')).toThrow(InputError);
  });
});

describe('fetchBoard', () => {
  it('makes one GET request and returns the parsed body', async () => {
    const fetchMock = respond({ jobs: [] });
    await expect(
      fetchBoard('greenhouse', 'acme', { fetch: fetchMock, userAgent: 'my-app/1.0' }),
    ).resolves.toEqual({ jobs: [] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe(buildBoardUrl('greenhouse', 'acme'));
    expect(init.method).toBe('GET');
    expect(init.headers).toMatchObject({ Accept: 'application/json', 'User-Agent': 'my-app/1.0' });
  });

  it('identifies itself by default', async () => {
    const fetchMock = respond([]);
    await fetchBoard('lever', 'acme', { fetch: fetchMock });
    const [, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect((init.headers as Record<string, string>)['User-Agent']).toContain('internowl-openjobs');
  });

  it('surfaces rate limiting without retrying', async () => {
    const fetchMock = respond('slow down', { status: 429, headers: { 'retry-after': '30' } });
    const error = await fetchBoard('ashby', 'acme', { fetch: fetchMock }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).retryAfterSeconds).toBe(30);
    expect((error as RateLimitError).code).toBe('RATE_LIMITED');
    expect((error as RateLimitError).message).toBe('Rate limited by api.ashbyhq.com');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads Retry-After dates and tolerates a missing header', async () => {
    const future = new Date(Date.now() + 120_000).toUTCString();
    const dated = (await fetchBoard('lever', 'acme', {
      fetch: respond('', { status: 429, headers: { 'retry-after': future } }),
    }).catch((caught: unknown) => caught)) as RateLimitError;
    expect(dated.retryAfterSeconds).toBeGreaterThan(100);
    expect(dated.retryAfterSeconds).toBeLessThanOrEqual(120);
    const bare = (await fetchBoard('lever', 'acme', { fetch: respond('', { status: 429 }) }).catch(
      (caught: unknown) => caught,
    )) as RateLimitError;
    expect(bare.retryAfterSeconds).toBeNull();
    const junk = (await fetchBoard('lever', 'acme', {
      fetch: respond('', { status: 429, headers: { 'retry-after': 'soon' } }),
    }).catch((caught: unknown) => caught)) as RateLimitError;
    expect(junk.retryAfterSeconds).toBeNull();
  });

  it('reports missing boards and server errors with their status', async () => {
    const missing = (await fetchBoard('greenhouse', 'nope', {
      fetch: respond('Not Found', { status: 404 }),
    }).catch((caught: unknown) => caught)) as FetchError;
    expect(missing).toBeInstanceOf(FetchError);
    expect(missing).toMatchObject({
      status: 404,
      code: 'FETCH_FAILED',
      message: 'No greenhouse job board named "nope"',
    });
    const broken = (await fetchBoard('greenhouse', 'acme', {
      fetch: respond('oops', { status: 503 }),
    }).catch((caught: unknown) => caught)) as FetchError;
    expect(broken).toMatchObject({ status: 503, message: 'Request failed with HTTP 503' });
  });

  it('reports bodies that are not JSON', async () => {
    const error = (await fetchBoard('greenhouse', 'acme', {
      fetch: respond('<html>maintenance</html>'),
    }).catch((caught: unknown) => caught)) as FetchError;
    expect(error.message).toBe('Response was not valid JSON');
  });

  it('wraps network failures', async () => {
    const failing = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const error = (await fetchBoard('lever', 'acme', { fetch: failing }).catch(
      (caught: unknown) => caught,
    )) as FetchError;
    expect(error).toMatchObject({ message: 'Network request failed', status: null });
    expect((error as { cause?: unknown }).cause).toBeInstanceOf(TypeError);
  });

  it('times out slow requests', async () => {
    const hanging = ((_: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      })) as unknown as typeof fetch;
    const error = (await fetchBoard('lever', 'acme', { fetch: hanging, timeoutMs: 20 }).catch(
      (caught: unknown) => caught,
    )) as FetchError;
    expect(error.message).toBe('Request timed out after 20 ms');
  });

  it('can be cancelled by the caller', async () => {
    const hanging = ((_: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        if (init.signal?.aborted) reject(new DOMException('aborted', 'AbortError'));
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      })) as unknown as typeof fetch;
    const controller = new AbortController();
    const pending = fetchBoard('lever', 'acme', {
      fetch: hanging,
      signal: controller.signal,
    }).catch((caught: unknown) => caught);
    controller.abort();
    expect(((await pending) as FetchError).message).toBe('Network request failed');

    const already = new AbortController();
    already.abort();
    const error = (await fetchBoard('lever', 'acme', {
      fetch: hanging,
      signal: already.signal,
    }).catch((caught: unknown) => caught)) as FetchError;
    expect(error).toBeInstanceOf(FetchError);
  });

  it('rejects bad board names before any request', async () => {
    const fetchMock = respond({});
    await expect(fetchBoard('greenhouse', '../x', { fetch: fetchMock })).rejects.toBeInstanceOf(
      InputError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails clearly when no fetch implementation exists', async () => {
    const original = globalThis.fetch;
    // @ts-expect-error simulating a runtime without fetch
    globalThis.fetch = undefined;
    try {
      await expect(fetchBoard('greenhouse', 'acme')).rejects.toBeInstanceOf(InputError);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('errors', () => {
  it('carry a code, details and a JSON form', () => {
    const cause = new Error('root');
    const error = new ParseError('lever', 'Record 3 is bad', 3, cause);
    expect(error).toBeInstanceOf(OpenJobsError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ParseError');
    expect((error as { cause?: unknown }).cause).toBe(cause);
    expect(JSON.parse(JSON.stringify(error))).toEqual({
      name: 'ParseError',
      code: 'PARSE_FAILED',
      message: 'Record 3 is bad',
      details: { source: 'lever', index: 3 },
    });
    expect(new ParseError('lever', 'x').index).toBeNull();
  });

  it('can be recognized without instanceof', () => {
    expect(isOpenJobsError(new InputError('x'))).toBe(true);
    expect(isOpenJobsError(new Error('x'))).toBe(false);
    expect(isOpenJobsError(null)).toBe(false);
    expect(new OpenJobsError('IO_FAILED', 'x').details).toEqual({});
  });
});

describe('fetchBoard limits', () => {
  it('rejects a timeout that is not a positive number', async () => {
    const never = vi.fn();
    for (const timeoutMs of [0, -1, Number.NaN]) {
      await expect(
        fetchBoard('lever', 'acme', { fetch: never as never, timeoutMs }),
      ).rejects.toBeInstanceOf(InputError);
    }
    expect(never).not.toHaveBeenCalled();
  });

  it('refuses responses over the size limit', async () => {
    const declared = async (): Promise<Response> =>
      new Response('[]', { headers: { 'content-length': '999999' } });
    await expect(
      fetchBoard('lever', 'acme', { fetch: declared, maxResponseSize: 1000 }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/larger than 1000/) });
    const undeclared = async (): Promise<Response> => new Response(`["${'x'.repeat(2000)}"]`);
    await expect(
      fetchBoard('lever', 'acme', { fetch: undeclared, maxResponseSize: 1000 }),
    ).rejects.toBeInstanceOf(FetchError);
  });

  it('does not follow redirects', async () => {
    const seen: unknown[] = [];
    const spy = async (_url: string, init?: { redirect?: string }): Promise<Response> => {
      seen.push(init?.redirect);
      return new Response('[]');
    };
    await fetchBoard('lever', 'acme', { fetch: spy });
    expect(seen).toEqual(['error']);
  });
});
