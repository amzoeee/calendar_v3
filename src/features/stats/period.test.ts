import { describe, expect, it } from 'vitest';
import { datesIn, parsePeriod, periodRange, periodTitle, shiftPeriod } from './period';

describe('periodRange', () => {
  it('covers the week from the chosen first day', () => {
    expect(periodRange('2026-12-17', 'week', 0)).toEqual({ start: '2026-12-13', end: '2026-12-19' });
    expect(periodRange('2026-12-13', 'week', 1)).toEqual({ start: '2026-12-07', end: '2026-12-13' });
  });

  it('covers calendar months, quarters and years', () => {
    expect(periodRange('2028-02-10', 'month', 0)).toEqual({ start: '2028-02-01', end: '2028-02-29' });
    expect(periodRange('2026-12-17', 'quarter', 0)).toEqual({ start: '2026-10-01', end: '2026-12-31' });
    expect(periodRange('2026-12-17', 'year', 0)).toEqual({ start: '2026-01-01', end: '2026-12-31' });
  });
});

describe('shiftPeriod', () => {
  it('moves by weeks and across years', () => {
    expect(shiftPeriod('2026-12-28', 'week', 1)).toBe('2027-01-04');
    expect(shiftPeriod('2026-11-15', 'quarter', 1)).toBe('2027-02-15');
  });

  it('holds to the end of a shorter month', () => {
    expect(shiftPeriod('2026-03-31', 'month', -1)).toBe('2026-02-28');
    expect(shiftPeriod('2028-02-29', 'year', 1)).toBe('2029-02-28');
  });
});

describe('periodTitle', () => {
  const title = (date: string, period: Parameters<typeof periodRange>[1]) => periodTitle(periodRange(date, period, 0), period);

  it('names each kind of period', () => {
    expect(title('2026-12-17', 'week')).toBe('December 13 – 19, 2026');
    expect(title('2026-12-17', 'month')).toBe('December 2026');
    expect(title('2026-12-17', 'quarter')).toBe('Oct – Dec 2026');
    expect(title('2026-12-17', 'year')).toBe('2026');
  });

  it('shortens a week for phones', () => {
    expect(periodTitle(periodRange('2026-12-17', 'week', 0), 'week', true)).toBe('Dec 13 – 19');
    expect(periodTitle(periodRange('2026-12-31', 'week', 0), 'week', true)).toBe('Dec 27 – Jan 2');
  });

  it('spells out both ends of a week that crosses a month or year', () => {
    expect(title('2026-12-01', 'week')).toBe('Nov 29 – Dec 5, 2026');
    expect(title('2026-12-31', 'week')).toBe('Dec 27, 2026 – Jan 2, 2027');
  });
});

it('datesIn includes both ends', () => {
  expect(datesIn({ start: '2026-12-30', end: '2027-01-01' })).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
});

it('parsePeriod falls back to week', () => {
  expect(parsePeriod('year')).toBe('year');
  expect(parsePeriod('decade')).toBe('week');
  expect(parsePeriod(undefined)).toBe('week');
});
