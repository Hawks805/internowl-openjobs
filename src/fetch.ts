import { FetchError, InputError, RateLimitError } from './errors.js';

export type FetchableSource = 'greenhouse' | 'lever' | 'lever-eu' | 'ashby';

/**
 * The parts of the Fetch API this module uses, declared here so that the
 * package's types do not depend on the DOM library or on `@types/node`.
 * The global `fetch` and `AbortSignal` satisfy them.
 */
export interface FetchResponseLike {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}
// The init argument is left open so that the platform's own `fetch`, whose
// RequestInit type differs between runtimes, is assignable.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FetchLike = (url: string, init?: any) => Promise<FetchResponseLike>;
export interface AbortSignalLike {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

export interface FetchBoardOptions {
  /** The `fetch` implementation to use. Defaults to the global one (Node 18+). */
  fetch?: FetchLike;
  /** Refuse responses larger than this many characters. Default 67,108,864 (64 MiB). */
  maxResponseSize?: number;
  /** Abort the request after this many milliseconds. Default 15000. */
  timeoutMs?: number;
  /** Sent as the `User-Agent` header. Identify your application here. */
  userAgent?: string;
  /** Cancels the request when aborted. */
  signal?: AbortSignalLike;
}

const BOARD_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/**
 * Builds the documented public endpoint for a company's job board. These
 * endpoints are published by each vendor for exactly this purpose and need no
 * credentials.
 */
export function buildBoardUrl(source: FetchableSource, board: string): string {
  if (typeof board !== 'string' || !BOARD_TOKEN.test(board)) {
    throw new InputError(
      'Board name may only contain letters, digits, dots, hyphens and underscores',
      { board },
    );
  }
  const token = encodeURIComponent(board);
  switch (source) {
    case 'greenhouse':
      return `https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true&pay_transparency=true`;
    case 'lever':
      return `https://api.lever.co/v0/postings/${token}?mode=json`;
    case 'lever-eu':
      return `https://api.eu.lever.co/v0/postings/${token}?mode=json`;
    case 'ashby':
      return `https://api.ashbyhq.com/posting-api/job-board/${token}?includeCompensation=true`;
    default:
      throw new InputError(`Cannot fetch from source "${String(source)}"`, {
        source,
        supported: ['greenhouse', 'lever', 'lever-eu', 'ashby'],
      });
  }
}

function retryAfter(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, Math.round((date - Date.now()) / 1000));
}

/**
 * Downloads one company's public job board and returns the parsed JSON, ready
 * for the matching parser or `processBatch`.
 *
 * This makes exactly one request. It does not retry, paginate around limits or
 * disguise itself: a 429 is surfaced as a {@link RateLimitError} carrying the
 * server's `Retry-After`, and it is the caller's job to wait.
 */
export async function fetchBoard(
  source: FetchableSource,
  board: string,
  options: FetchBoardOptions = {},
): Promise<unknown> {
  const url = buildBoardUrl(source, board);
  const doFetch =
    options.fetch ?? ((globalThis as { fetch?: unknown }).fetch as FetchLike | undefined);
  if (typeof doFetch !== 'function') {
    throw new InputError('No fetch implementation available; pass one in options.fetch');
  }

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 15_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new InputError('timeoutMs must be a positive number of milliseconds', { timeoutMs });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = (): void => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    let response: FetchResponseLike;
    try {
      response = await doFetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent':
            options.userAgent ??
            'internowl-openjobs (+https://github.com/Hawks805/internowl-openjobs)',
        },
        // The vendor endpoints answer directly. A redirect would send the
        // request somewhere the caller did not choose.
        redirect: 'error',
        signal: controller.signal,
      });
    } catch (cause) {
      const timedOut = controller.signal.aborted && !options.signal?.aborted;
      throw new FetchError(
        timedOut ? `Request timed out after ${timeoutMs} ms` : 'Network request failed',
        url,
        null,
        cause,
      );
    }

    if (response.status === 429) {
      throw new RateLimitError(url, retryAfter(response.headers.get('retry-after')));
    }
    if (response.status === 404) {
      throw new FetchError(`No ${source} job board named "${board}"`, url, 404);
    }
    if (!response.ok) {
      throw new FetchError(`Request failed with HTTP ${response.status}`, url, response.status);
    }
    const maxSize = options.maxResponseSize ?? 64 * 1024 * 1024;
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxSize) {
      throw new FetchError(`Response is larger than ${maxSize} characters`, url, response.status);
    }
    let body: string;
    try {
      body = await response.text();
    } catch (cause) {
      throw new FetchError('Response body could not be read', url, response.status, cause);
    }
    if (body.length > maxSize) {
      throw new FetchError(`Response is larger than ${maxSize} characters`, url, response.status);
    }
    try {
      return JSON.parse(body) as unknown;
    } catch (cause) {
      throw new FetchError('Response was not valid JSON', url, response.status, cause);
    }
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}
