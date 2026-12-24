import { describe, expect, it } from 'vitest';
import { parseSince } from '@src/application/ui/cli/parse-since.ts';

/** Epoch ms for a UTC wall-clock time, built via `setUTCFullYear` so low years stay low (never `Date.UTC`). */
const utcMs = (
  year: number,
  monthIndex: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0
): number => {
  const date = new Date(0);
  date.setUTCFullYear(year, monthIndex, day);
  date.setUTCHours(hour, minute, second, millisecond);
  return date.getTime();
};

/** Epoch ms for a local wall-clock time, built via `setFullYear` so low years stay low. */
const localMs = (
  year: number,
  monthIndex: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0
): number => {
  const date = new Date(0);
  date.setFullYear(year, monthIndex, day);
  date.setHours(hour, minute, second, millisecond);
  return date.getTime();
};

const expectSinceMs = (raw: string | undefined, expected: number | undefined): void => {
  const result = parseSince(raw);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.sinceMs).toBe(expected);
};

const expectRejected = (raw: string): void => {
  const result = parseSince(raw);
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error).toBe(`--since must be an ISO date (e.g. 2026-01-31 or 2026-01-31T09:00:00Z) — got '${raw}'`);
};

describe('parseSince', () => {
  it('REQ-1.AC-1 date-only 2026-06-01 is midnight UTC', () => {
    expectSinceMs('2026-06-01', utcMs(2026, 5, 1));
  });

  it('REQ-1.AC-1 date-only 0001-01-01 is midnight UTC in year 1', () => {
    expectSinceMs('0001-01-01', utcMs(1, 0, 1));
  });

  it('REQ-1.AC-2 date-time forms accepted, offset-less read as local time', () => {
    expectSinceMs('2026-06-01T09:00', localMs(2026, 5, 1, 9, 0));
    expectSinceMs('2026-06-01T09:00Z', utcMs(2026, 5, 1, 9, 0));
    expectSinceMs('2026-06-01T09:00:00', localMs(2026, 5, 1, 9, 0, 0));
    expectSinceMs('2026-06-01T09:00:00.123', localMs(2026, 5, 1, 9, 0, 0, 123));
    expectSinceMs('2026-06-01T09:00:00.5Z', utcMs(2026, 5, 1, 9, 0, 0, 500));
    expectSinceMs('2026-06-01T09:00:00.123456Z', utcMs(2026, 5, 1, 9, 0, 0, 123));
    expectSinceMs('2026-06-01T09:00+02:00', utcMs(2026, 5, 1, 9, 0) - 120 * 60_000);
    expectSinceMs('2026-06-01T09:00:00.123+02:00', utcMs(2026, 5, 1, 9, 0, 0, 123) - 120 * 60_000);
    expectSinceMs('2026-06-01T09:00-05:30', utcMs(2026, 5, 1, 9, 0) + 330 * 60_000);
  });

  it('REQ-1.AC-2 low-year date-time 0001-06-01T09:00Z is accepted in year 1', () => {
    expectSinceMs('0001-06-01T09:00Z', utcMs(1, 5, 1, 9, 0));
  });

  it('REQ-1.AC-3 non-ISO values rejected', () => {
    for (const raw of [
      'June 1 2026',
      '2026/06/01',
      '2026-6-1',
      '2026',
      '2026-06',
      '',
      'last-tuesday',
      '2026-06-01 09:00:00',
      '2026-06-01T09',
      '2026-06-01T09:00:00+0200',
      '2026-06-01T09:00:00Zjunk',
    ]) {
      expectRejected(raw);
    }
  });

  it('REQ-1.AC-4 impossible dates and times rejected', () => {
    for (const raw of [
      '2026-02-30',
      '2026-04-31',
      '2025-02-29',
      '2026-13-01',
      '2026-06-01T25:00Z',
      '2026-00-01',
      '2026-01-00',
      '2026-01-32',
      '2026-06-01T24:00Z',
      '2026-06-01T09:60Z',
      '2026-06-01T09:00:60Z',
      '2026-02-30T09:00:00Z',
      '2026-02-30T09:00',
      '2025-02-29T09:00:00Z',
      '2026-02-30T09:00+02:00',
      '2026-06-01T25:00',
      '2026-06-01T24:00',
      '2026-06-01T09:60',
      '2026-06-01T09:00:60',
      '2026-06-01T09:60+02:00',
      '2026-06-01T09:00:60+02:00',
      '2026-06-01T09:00+24:00',
      '2026-06-01T09:00+99:99',
      '2026-06-01T09:00+02:60',
    ]) {
      expectRejected(raw);
    }
  });

  it('REQ-1.AC-5 leap day 2028-02-29 accepted', () => {
    expectSinceMs('2028-02-29', utcMs(2028, 1, 29));
    expectSinceMs('2028-02-29T09:00:00Z', utcMs(2028, 1, 29, 9, 0));
  });

  it('REQ-1.AC-2 extreme-but-real offsets accepted', () => {
    expectSinceMs('2026-06-01T09:00+23:59', utcMs(2026, 5, 1, 9, 0) - 1439 * 60_000);
    expectSinceMs('2026-06-01T09:00-23:59', utcMs(2026, 5, 1, 9, 0) + 1439 * 60_000);
  });

  it('returns no cutoff when the flag is absent', () => {
    expectSinceMs(undefined, undefined);
  });
});
