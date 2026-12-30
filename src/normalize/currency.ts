export interface CurrencyOptions {
  /** What a bare `$` means. Default `USD`. Pass null to leave it unresolved. */
  defaultDollarCurrency?: string | null;
}

/** ISO 4217 codes recognized when they appear as standalone words. */
export const CURRENCY_CODES: readonly string[] = [
  'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'JPY', 'CNY', 'INR', 'CHF', 'SEK', 'NOK', 'DKK',
  'PLN', 'CZK', 'HUF', 'RON', 'BGN', 'BRL', 'MXN', 'ARS', 'CLP', 'COP', 'PEN', 'SGD', 'HKD',
  'TWD', 'KRW', 'THB', 'MYR', 'IDR', 'PHP', 'VND', 'ILS', 'AED', 'SAR', 'TRY', 'ZAR', 'NGN',
  'KES', 'EGP', 'UAH', 'RUB',
]; // prettier-ignore

const CODE_SET = new Set(CURRENCY_CODES);

/**
 * Prefixed dollar signs and other multi-character markers, checked before
 * single symbols. The prefixes are case-sensitive and must touch the `$`:
 * "a $25/hr rate" and "San Diego, CA $80,000" are not Australian or Canadian.
 */
const PREFIXED: ReadonlyArray<[RegExp, string]> = [
  [/(?<![A-Za-z])US\$/, 'USD'],
  [/(?<![A-Za-z])(?:CA|CAD|CDN|C)\$/, 'CAD'],
  [/(?<![A-Za-z])(?:AU|AUD|A)\$/, 'AUD'],
  [/(?<![A-Za-z])NZ\$/, 'NZD'],
  [/(?<![A-Za-z])HK\$/, 'HKD'],
  [/(?<![A-Za-z])(?:SG|S)\$/, 'SGD'],
  [/(?<![A-Za-z])R\$/, 'BRL'],
  [/(?<![A-Za-z])(?:MX|MEX)\$/, 'MXN'],
  [/(?<![A-Za-z])NT\$/, 'TWD'],
  [/(?<![A-Za-z])(?:CN|RMB)\s?¥|\bRMB\b|元/, 'CNY'],
  [/\bzł|\bzl\b/i, 'PLN'],
  [/\bKč/i, 'CZK'],
];

const SYMBOLS: ReadonlyArray<[string, string]> = [
  ['€', 'EUR'],
  ['£', 'GBP'],
  ['¥', 'JPY'],
  ['￥', 'JPY'],
  ['₹', 'INR'],
  ['₩', 'KRW'],
  ['₪', 'ILS'],
  ['₽', 'RUB'],
  ['₺', 'TRY'],
  ['₴', 'UAH'],
  ['₫', 'VND'],
  ['฿', 'THB'],
  ['₱', 'PHP'],
  ['₦', 'NGN'],
];

/**
 * Identifies the currency a piece of salary text is written in. Explicit ISO
 * codes win over symbols, and prefixed dollars (`C$`, `A$`, `US$`) win over a
 * bare `$`. Returns an ISO 4217 code or null.
 */
export function detectCurrency(text: unknown, options: CurrencyOptions = {}): string | null {
  if (typeof text !== 'string' || text === '') return null;

  // Case-sensitive on purpose: "per" and "try" are words, "PEN" and "TRY" are codes.
  for (const match of text.matchAll(/(?<![A-Za-z])[A-Z]{3}(?![A-Za-z])/g)) {
    if (CODE_SET.has(match[0])) return match[0];
  }
  for (const [pattern, code] of PREFIXED) {
    if (pattern.test(text)) return code;
  }
  for (const [symbol, code] of SYMBOLS) {
    if (text.includes(symbol)) return code;
  }
  if (text.includes('$')) {
    return options.defaultDollarCurrency === undefined ? 'USD' : options.defaultDollarCurrency;
  }
  return null;
}

/** Uppercases and validates a currency code from structured data. */
export function normalizeCurrencyCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(code)) return code;
  return detectCurrency(value);
}
