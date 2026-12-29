import { describe, expect, it } from 'vitest';
import {
  addHoursToDbString,
  dateToDbString,
  dayStrOfInstant,
  dbStringToUtcMillis,
  dbStringToWallClock,
  DEFAULT_TIMEZONE,
  formatClockTime,
  formatEventTimeRange,
  instantsForWallClock,
  shiftDateStr,
  wallClockToDbString,
} from './timezone';

describe('wallClockToDbString', () => {
  it('converts a wall clock into UTC, either side of a clock change', () => {
    expect(wallClockToDbString('2026-07-01T12:00', 'America/New_York')).toBe('2026-07-01 16:00:00');
    expect(wallClockToDbString('2026-01-01T12:00', 'America/New_York')).toBe('2026-01-01 17:00:00');
    expect(wallClockToDbString('2026-01-16T08:00', 'Asia/Tokyo')).toBe('2026-01-15 23:00:00');
  });

  it('reads a time skipped when clocks go forward as an hour later', () => {
    expect(wallClockToDbString('2026-03-08T02:30', DEFAULT_TIMEZONE)).toBe('2026-03-08 10:30:00');
    expect(dbStringToWallClock('2026-03-08 10:30:00', DEFAULT_TIMEZONE)).toBe('2026-03-08 03:30:00');
  });
});

describe('instantsForWallClock', () => {
  it.each([
    [DEFAULT_TIMEZONE, '2026-11-01T01:30', ['2026-11-01T08:30:00.000Z', '2026-11-01T09:30:00.000Z']],
    ['Europe/London', '2026-10-25T01:30', ['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z']],
    [DEFAULT_TIMEZONE, '2026-11-01T00:30', ['2026-11-01T07:30:00.000Z']],
    [DEFAULT_TIMEZONE, '2026-11-01T02:30', ['2026-11-01T10:30:00.000Z']],
  ])('%s %s', (zone, wallClock, expected) => {
    expect(instantsForWallClock(wallClock, zone).map((ms) => new Date(ms).toISOString())).toEqual(expected);
  });
});

describe('DB strings', () => {
  it('are UTC, and round-trip through the hour that repeats', () => {
    const ms = Date.UTC(2026, 10, 1, 9, 30);
    expect(dateToDbString(new Date(ms))).toBe('2026-11-01 09:30:00');
    expect(dbStringToUtcMillis('2026-11-01 09:30:00')).toBe(ms);
    expect(dbStringToWallClock('2026-11-01 08:30:00', DEFAULT_TIMEZONE)).toBe('2026-11-01 01:30:00');
    expect(dbStringToWallClock('2026-11-01 09:30:00', DEFAULT_TIMEZONE)).toBe('2026-11-01 01:30:00');
  });
});

describe('dayStrOfInstant', () => {
  it('uses the given zone, not UTC', () => {
    expect(dayStrOfInstant(Date.UTC(2026, 0, 1, 6), DEFAULT_TIMEZONE)).toBe('2025-12-31');
    expect(dayStrOfInstant(Date.UTC(2026, 0, 1, 6), 'UTC')).toBe('2026-01-01');
  });
});

describe('shiftDateStr', () => {
  it('handles month, leap-year and year boundaries', () => {
    expect(shiftDateStr('2026-02-28', 1)).toBe('2026-03-01');
    expect(shiftDateStr('2024-02-28', 1)).toBe('2024-02-29');
    expect(shiftDateStr('2026-01-01', -1)).toBe('2025-12-31');
  });

  it('is unaffected by DST', () => {
    expect(shiftDateStr('2026-03-07', 2)).toBe('2026-03-09');
  });
});

describe('addHoursToDbString', () => {
  it('rolls over midnight and the year', () => {
    expect(addHoursToDbString('2026-12-31 23:30:00', 1)).toBe('2027-01-01 00:30:00');
  });

  it('handles negative hours', () => {
    expect(addHoursToDbString('2026-03-01 00:15:00', -1)).toBe('2026-02-28 23:15:00');
  });
});

describe('formatting', () => {
  it('drops the leading zero', () => {
    expect(formatClockTime(new Date(Date.UTC(2026, 0, 1, 9, 5)))).toBe('9:05am');
  });

  it('dates both ends of a range that crosses midnight', () => {
    const start = new Date(Date.UTC(2026, 7, 12, 22));
    const end = new Date(Date.UTC(2026, 7, 13, 7));
    expect(formatEventTimeRange(start, end)).toBe('Aug 12 10pm – Aug 13 7am');
  });

  it('leaves same-day ranges undated', () => {
    const start = new Date(Date.UTC(2026, 7, 12, 10));
    const end = new Date(Date.UTC(2026, 7, 12, 11, 30));
    expect(formatEventTimeRange(start, end)).toBe('10 – 11:30am');
  });
});
