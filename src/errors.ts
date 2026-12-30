export type ErrorCode =
  | 'INVALID_INPUT'
  | 'PARSE_FAILED'
  | 'UNSUPPORTED_SOURCE'
  | 'VALIDATION_FAILED'
  | 'FETCH_FAILED'
  | 'RATE_LIMITED'
  | 'IO_FAILED';

export interface ErrorDetails {
  [key: string]: unknown;
}

/**
 * Base class for every error this library throws or collects. Check `code`
 * rather than the message; messages may be reworded between releases.
 */
export class OpenJobsError extends Error {
  readonly code: ErrorCode;
  readonly details: ErrorDetails;

  constructor(code: ErrorCode, message: string, details: ErrorDetails = {}, cause?: unknown) {
    super(message);
    this.name = 'OpenJobsError';
    this.code = code;
    this.details = details;
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
  }

  toJSON(): { name: string; code: ErrorCode; message: string; details: ErrorDetails } {
    return { name: this.name, code: this.code, message: this.message, details: this.details };
  }
}

/** The input could not be used at all (wrong type, unreadable JSON, bad option). */
export class InputError extends OpenJobsError {
  constructor(message: string, details: ErrorDetails = {}, cause?: unknown) {
    super('INVALID_INPUT', message, details, cause);
    this.name = 'InputError';
  }
}

/** One record in a payload could not be turned into a listing. */
export class ParseError extends OpenJobsError {
  /** Position of the record in the input, when known. */
  readonly index: number | null;
  readonly source: string;

  constructor(source: string, message: string, index: number | null = null, cause?: unknown) {
    super('PARSE_FAILED', message, { source, index }, cause);
    this.name = 'ParseError';
    this.source = source;
    this.index = index;
  }
}

/** Thrown by `assertValidListing` when a listing has error-level issues. */
export class ValidationError extends OpenJobsError {
  constructor(message: string, details: ErrorDetails = {}) {
    super('VALIDATION_FAILED', message, details);
    this.name = 'ValidationError';
  }
}

/** A request to a public job board endpoint failed. */
export class FetchError extends OpenJobsError {
  readonly status: number | null;
  readonly url: string;

  constructor(message: string, url: string, status: number | null = null, cause?: unknown) {
    super('FETCH_FAILED', message, { url, status }, cause);
    this.name = 'FetchError';
    this.url = url;
    this.status = status;
  }
}

/** The endpoint answered 429. The library never retries on its own. */
export class RateLimitError extends OpenJobsError {
  readonly url: string;
  /** Seconds the server asked callers to wait, when it said. */
  readonly retryAfterSeconds: number | null;

  constructor(url: string, retryAfterSeconds: number | null) {
    super('RATE_LIMITED', `Rate limited by ${new URL(url).host}`, { url, retryAfterSeconds });
    this.name = 'RateLimitError';
    this.url = url;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isOpenJobsError(value: unknown): value is OpenJobsError {
  if (value instanceof OpenJobsError) return true;
  // The package ships as both ESM and CommonJS. An error created by the other
  // copy fails `instanceof`, so fall back to its shape.
  return (
    value instanceof Error &&
    typeof (value as { code?: unknown }).code === 'string' &&
    typeof (value as { toJSON?: unknown }).toJSON === 'function' &&
    /^(?:OpenJobs|Input|Parse|Validation|Fetch|RateLimit)Error$/.test(value.name)
  );
}
