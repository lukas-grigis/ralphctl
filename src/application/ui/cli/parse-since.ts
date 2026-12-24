/** Strict parsing/validation for the `ralphctl runs stats --since` flag value. */

/** Validation outcome: a cutoff instant, no cutoff (flag absent), or a user-facing error. */
export type ParseSinceResult =
  { readonly ok: true; readonly sinceMs: number | undefined } | { readonly ok: false; readonly error: string };

const MS_PER_MINUTE = 60_000;

/**
 * The accepted `--since` grammar, anchored so nothing extra (trimming, a space separator,
 * colon-less offsets, relative dates) slips through: `YYYY-MM-DD`, or
 * `YYYY-MM-DDTHH:mm[:SS[.fraction]][Z|±HH:mm]`. Groups: 1 year, 2 month, 3 day, 4 hour,
 * 5 minute, 6 second, 7 fraction digits, 8 offset (`Z` or `±HH:mm`).
 */
const SINCE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** Fractional-second digits to milliseconds: pad short fractions, truncate long ones (`5` → 500, `123456` → 123). */
const fractionToMs = (fraction: string | undefined): number =>
  fraction === undefined ? 0 : Number(fraction.padEnd(3, '0').slice(0, 3));

/** A `±HH:mm` offset as signed minutes east of UTC (`+02:00` → 120, `-05:30` → -330). */
const offsetToMinutes = (offset: string): number => {
  const sign = offset.startsWith('-') ? -1 : 1;
  return sign * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6)));
};

/**
 * Validate a `--since` value. `undefined` (flag absent) means no cutoff. A date-only value is
 * midnight UTC; a date-time with `Z`/an offset is that UTC instant; a date-time without an
 * offset is read as local time. Anything outside the grammar — or that does not exist on the
 * calendar (`2026-02-30`, `2026-13-01`, `T25:00`) — is rejected, so the filter covers exactly
 * the starting instant that was asked for, never a rolled-over neighbouring day.
 */
export const parseSince = (raw: string | undefined): ParseSinceResult => {
  if (raw === undefined) return { ok: true, sinceMs: undefined };
  const parts = SINCE_RE.exec(raw);
  if (parts === null || !isRealCalendar(parts)) {
    return {
      ok: false,
      error: `--since must be an ISO date (e.g. 2026-01-31 or 2026-01-31T09:00:00Z) — got '${raw}'`,
    };
  }
  const [, yearPart, monthPart, dayPart, hourPart, minutePart, secondPart, fractionPart, offsetPart] = parts;
  const year = Number(yearPart);
  const month = Number(monthPart);
  const day = Number(dayPart);

  if (hourPart === undefined) {
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    date.setUTCHours(0, 0, 0, 0);
    return { ok: true, sinceMs: date.getTime() };
  }

  const hour = Number(hourPart);
  const minute = Number(minutePart ?? '0');
  const second = Number(secondPart ?? '0');
  const millisecond = fractionToMs(fractionPart);

  if (offsetPart === undefined) {
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(hour, minute, second, millisecond);
    return { ok: true, sinceMs: date.getTime() };
  }

  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);
  const sinceMs = offsetPart === 'Z' ? date.getTime() : date.getTime() - offsetToMinutes(offsetPart) * MS_PER_MINUTE;
  return { ok: true, sinceMs };
};

/**
 * Calendar-reality check: the setter-based construction above rolls impossible values into a
 * neighbouring real day (`2026-02-30` → `2026-03-02`), so rebuild the value and read its
 * fields back — any mismatch means the asked-for date/time does not exist. UTC reads are
 * exact; local reads compare only the date (a wall-clock in a DST spring-forward gap, e.g.
 * `02:30` on the day clocks jump, shifts by an hour yet still names the asked-for calendar
 * date, so it is accepted rather than falsely rejected). Clock fields are therefore range-
 * checked directly (hour ≤ 23, minute/second ≤ 59): an out-of-range minute/second rolls
 * within the same day (`09:60` → `10:00`), so the date-only local compare would miss it.
 */
const isRealCalendar = (parts: RegExpExecArray): boolean => {
  const [, yearPart, monthPart, dayPart, hourPart, minutePart, secondPart, fractionPart, offsetPart] = parts;
  const year = Number(yearPart);
  const month = Number(monthPart);
  const day = Number(dayPart);
  if (!isValidOffset(offsetPart)) return false;

  if (hourPart === undefined) {
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  }

  const hour = Number(hourPart);
  const minute = Number(minutePart ?? '0');
  const second = Number(secondPart ?? '0');
  const millisecond = fractionToMs(fractionPart);
  if (hour > 23 || minute > 59 || second > 59) return false;

  if (offsetPart === undefined) {
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(hour, minute, second, millisecond);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  }

  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);
  return utcFieldsMatch(date, year, month, day, hour, minute, second, millisecond);
};

/** Whether a UTC readout still names exactly the wall-clock fields it was built from. */
const utcFieldsMatch = (
  date: Date,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  millisecond: number
): boolean =>
  date.getUTCFullYear() === year &&
  date.getUTCMonth() === month - 1 &&
  date.getUTCDate() === day &&
  date.getUTCHours() === hour &&
  date.getUTCMinutes() === minute &&
  date.getUTCSeconds() === second &&
  date.getUTCMilliseconds() === millisecond;

/** A `±HH:mm` offset is real only with `HH` ≤ 23 and `mm` ≤ 59 (`Z` and an absent offset always pass). */
const isValidOffset = (offset: string | undefined): boolean => {
  if (offset === undefined || offset === 'Z') return true;
  const hours = Number(offset.slice(1, 3));
  const minutes = Number(offset.slice(4, 6));
  return hours <= 23 && minutes <= 59;
};
