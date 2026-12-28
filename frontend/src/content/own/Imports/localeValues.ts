// Parses numbers and dates typed in a spreadsheet the way the user's locale
// writes them. CSV files are read as plain text so that values such as
// "12,5" (Spanish decimal comma), "03/02/2024" (day first) or "0012345"
// (barcode with leading zeros) are not reinterpreted by the spreadsheet
// library before the user sees them.

export interface ImportLocale {
  decimal: '.' | ',';
  dayFirst: boolean;
}

const toBcp47 = (language: string) => {
  const [lang, region] = (language || 'en').split(/[-_]/);
  if (lang.toLowerCase() === 'en' && !region) return 'en-US';
  return region ? `${lang}-${region.toUpperCase()}` : lang;
};

export const getImportLocale = (language: string): ImportLocale => {
  const tag = toBcp47(language);
  let decimal: ImportLocale['decimal'] = '.';
  let dayFirst = false;
  try {
    const separator = new Intl.NumberFormat(tag)
      .formatToParts(1.5)
      .find(({ type }) => type === 'decimal')?.value;
    decimal = separator === ',' ? ',' : '.';
    const order = new Intl.DateTimeFormat(tag, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    })
      .formatToParts(new Date(Date.UTC(2024, 0, 31)))
      .filter(({ type }) => type === 'day' || type === 'month')
      .map(({ type }) => type);
    dayFirst = order[0] === 'day';
  } catch {
    // Unknown locale: keep the defaults (dot decimal, month first).
  }
  return { decimal, dayFirst };
};

const escape = (char: string) => (char === '.' ? '\\.' : char);

/**
 * Removes thousands separators and normalizes the decimal separator.
 * Returns undefined when the text is not a number in the given locale.
 *
 * - "1.234,50" with a comma locale -> "1234.50"
 * - "1,234.50" with a dot locale -> "1234.50"
 * - "12.5" with a comma locale -> "12.5" (a dot not followed by a group of
 *   three digits can only be a decimal point)
 * - "12,5" with a dot locale -> undefined (ambiguous, reported to the user)
 */
const normalizeNumber = (raw: string, locale: ImportLocale) => {
  const text = raw.trim().replace(/[\s  ']/g, '');
  if (!text) return undefined;
  const decimal = locale.decimal;
  const group = decimal === ',' ? '.' : ',';
  const d = escape(decimal);
  const g = escape(group);
  const sign = '[+-]?';
  const grouped = new RegExp(
    `^(${sign})(\\d{1,3}(?:${g}\\d{3})+|\\d+)(?:${d}(\\d+))?$`
  );
  const match = grouped.exec(text);
  if (match) {
    const [, s, integer, fraction] = match;
    return `${s}${integer.split(group).join('')}${
      fraction != null ? `.${fraction}` : ''
    }`;
  }
  // A dot decimal (or scientific notation) is still accepted in comma
  // locales when it cannot be read as a thousands separator.
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) {
    if (decimal === ',' && /^[+-]?\d{1,3}(?:\.\d{3})+$/.test(text)) {
      return undefined;
    }
    return text;
  }
  return undefined;
};

export const parseLocaleNumber = (
  raw: string,
  locale: ImportLocale
): number | undefined => {
  const normalized = normalizeNumber(raw, locale);
  if (normalized === undefined) return undefined;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : undefined;
};

/** Returns the integer as a string of digits so that long ids keep their precision. */
export const parseLocaleInteger = (
  raw: string,
  locale: ImportLocale
): string | undefined => {
  const normalized = normalizeNumber(raw, locale);
  if (normalized === undefined || !/^[+-]?\d+$/.test(normalized)) {
    return undefined;
  }
  return normalized;
};

const excelEpochOffset = 25569;
const msPerDay = 24 * 60 * 60 * 1000;

const toSerial = (
  year: number,
  month: number,
  day: number,
  hours = 0,
  minutes = 0,
  seconds = 0,
  ms = 0
) => {
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    hours > 23 ||
    minutes > 59 ||
    seconds > 59
  ) {
    return undefined;
  }
  const time = Date.UTC(year, month - 1, day, hours, minutes, seconds, ms);
  const date = new Date(time);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  // Same convention as the spreadsheet library and the API: the wall-clock
  // time written in the file, counted in days since 1899-12-30.
  return time / msPerDay + excelEpochOffset;
};

const timePart =
  '(?:[ T](\\d{1,2}):(\\d{2})(?::(\\d{2})(?:[.,](\\d{1,3}))?)?)?';

const parseTime = (groups: string[]) =>
  groups.map((value) => (value == null ? 0 : Number(value)));

const milliseconds = (fraction?: string) =>
  fraction == null ? 0 : Number(fraction.padEnd(3, '0'));

/**
 * Parses a date written as ISO (2024-03-02), or with day and month in the
 * locale's order (02/03/2024 in Spanish, 03/02/2024 in US English), with an
 * optional time. Returns the spreadsheet serial number that the API expects.
 */
export const parseLocaleDate = (
  raw: string,
  locale: ImportLocale
): number | undefined => {
  const text = raw.trim();
  if (!text) return undefined;
  const iso = new RegExp(
    `^(\\d{4})-(\\d{1,2})-(\\d{1,2})${timePart}(?:Z)?$`
  ).exec(text);
  if (iso) {
    const [, y, m, d, h, mi, s, ms] = iso;
    const [hours, minutes, seconds] = parseTime([h, mi, s]);
    return toSerial(
      Number(y),
      Number(m),
      Number(d),
      hours,
      minutes,
      seconds,
      milliseconds(ms)
    );
  }
  const local = new RegExp(
    `^(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{2}|\\d{4})${timePart}$`
  ).exec(text);
  if (local) {
    const [, first, second, y, h, mi, s, ms] = local;
    const [day, month] = locale.dayFirst
      ? [Number(first), Number(second)]
      : [Number(second), Number(first)];
    const year = y.length === 2 ? 2000 + Number(y) : Number(y);
    const [hours, minutes, seconds] = parseTime([h, mi, s]);
    return toSerial(
      year,
      month,
      day,
      hours,
      minutes,
      seconds,
      milliseconds(ms)
    );
  }
  // A serial number typed or exported as text.
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
  return undefined;
};
