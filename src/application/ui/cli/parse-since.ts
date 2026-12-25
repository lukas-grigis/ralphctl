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

/** The numeric fields of a `--since` value as written; the time fields are 0 for a date-only value. */
interface SinceFields {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hasTime: boolean;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly millisecond: number;
  readonly offset: string | undefined;
}

/** Fractional-second digits to milliseconds: pad short fractions, truncate long ones (`5` → 500, `123456` → 123). */
const fractionToMs = (fraction: string | undefined): number =>
  fraction === undefined ? 0 : Number(fraction.padEnd(3, '0').slice(0, 3));

/** A `±HH:mm` offset as signed minutes east of UTC (`+02:00` → 120, `-05:30` → -330). */
const offsetToMinutes = (offset: string): number => {
  const sign = offset.startsWith('-') ? -1 : 1;
  return sign * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6)));
};

/** `SINCE_RE` groups as numbers; the regex guarantees the minute group is present when the hour is. */
const toFields = (parts: RegExpExecArray): SinceFields => {
  const [, yearPart, monthPart, dayPart, hourPart, minutePart, secondPart, fractionPart, offsetPart] = parts;
  const hasTime = hourPart !== undefined;
  return {
    year: Number(yearPart),
    month: Number(monthPart),
    day: Number(dayPart),
    hasTime,
    hour: hasTime ? Number(hourPart) : 0,
    minute: hasTime ? Number(minutePart) : 0,
    second: Number(secondPart ?? '0'),
    millisecond: fractionToMs(fractionPart),
    offset: offsetPart,
  };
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
  const fields = parts === null ? undefined : toFields(parts);
  if (fields === undefined || !isRealCalendar(fields)) {
    return {
      ok: false,
      error: `--since must be an ISO date (e.g. 2026-01-31 or 2026-01-31T09:00:00Z) — got '${raw}'`,
    };
  }
  const date = buildDate(fields);
  const sinceMs =
    fields.offset === undefined || fields.offset === 'Z'
      ? date.getTime()
      : date.getTime() - offsetToMinutes(fields.offset) * MS_PER_MINUTE;
  return { ok: true, sinceMs };
};

/**
 * Build the instant the fields name: UTC for a date-only value or a `Z`/`±HH:mm` date-time
 * (the offset is shifted out by the caller), local for an offset-less date-time. The setters
 * roll impossible fields into a neighbouring day (`2026-02-30` → `2026-03-02`) —
 * `isRealCalendar` reads the fields back before the result is trusted.
 */
const buildDate = (fields: SinceFields): Date => {
  const date = new Date(0);
  if (!fields.hasTime || fields.offset !== undefined) {
    date.setUTCFullYear(fields.year, fields.month - 1, fields.day);
    date.setUTCHours(fields.hour, fields.minute, fields.second, fields.millisecond);
  } else {
    date.setFullYear(fields.year, fields.month - 1, fields.day);
    date.setHours(fields.hour, fields.minute, fields.second, fields.millisecond);
  }
  return date;
};

/**
 * Calendar-reality check: rebuild the value and read its fields back — any mismatch means the
 * asked-for date/time does not exist. UTC reads are exact; local reads compare only the date
 * (a wall-clock in a DST spring-forward gap, e.g. `02:30` on the day clocks jump, shifts by an
 * hour yet still names the asked-for calendar date, so it is accepted rather than falsely
 * rejected). Clock fields are therefore range-checked directly (hour ≤ 23, minute/second ≤ 59):
 * an out-of-range minute/second rolls within the same day (`09:60` → `10:00`), so the
 * date-only local compare would miss it.
 */
const isRealCalendar = (fields: SinceFields): boolean => {
  if (!isValidOffset(fields.offset)) return false;
  if (fields.hour > 23 || fields.minute > 59 || fields.second > 59) return false;
  const date = buildDate(fields);
  return fields.hasTime && fields.offset === undefined ? localDateMatches(date, fields) : utcFieldsMatch(date, fields);
};

/** Whether a UTC readout still names exactly the wall-clock fields it was built from. */
const utcFieldsMatch = (date: Date, fields: SinceFields): boolean =>
  date.getUTCFullYear() === fields.year &&
  date.getUTCMonth() === fields.month - 1 &&
  date.getUTCDate() === fields.day &&
  date.getUTCHours() === fields.hour &&
  date.getUTCMinutes() === fields.minute &&
  date.getUTCSeconds() === fields.second &&
  date.getUTCMilliseconds() === fields.millisecond;

/** Whether a local readout still names the calendar date it was built from (see `isRealCalendar`). */
const localDateMatches = (date: Date, fields: SinceFields): boolean =>
  date.getFullYear() === fields.year && date.getMonth() === fields.month - 1 && date.getDate() === fields.day;

/** A `±HH:mm` offset is real only with `HH` ≤ 23 and `mm` ≤ 59 (`Z` and an absent offset always pass). */
const isValidOffset = (offset: string | undefined): boolean => {
  if (offset === undefined || offset === 'Z') return true;
  const hours = Number(offset.slice(1, 3));
  const minutes = Number(offset.slice(4, 6));
  return hours <= 23 && minutes <= 59;
};
