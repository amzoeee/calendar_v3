import { describe, expect, it } from 'vitest';
import { buildRecurrence, normalizeRule } from './recurrence';

const NY = { local: '2026-01-12T10:00', timeZone: 'America/New_York' };

describe('normalizeRule', () => {
  it('writes the rule the way Google stores it, in a fixed order', () => {
    expect(normalizeRule('byday=mo,we;freq=weekly', NY)).toBe('RRULE:FREQ=WEEKLY;BYDAY=MO,WE');
    expect(normalizeRule('RRULE:FREQ=MONTHLY;BYDAY=1FR', NY)).toBe('RRULE:FREQ=MONTHLY;BYDAY=1FR');
    expect(normalizeRule('FREQ=DAILY;INTERVAL=2;COUNT=10', NY)).toBe('RRULE:FREQ=DAILY;INTERVAL=2;COUNT=10');
    expect(normalizeRule('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', NY)).toBe('RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1');
  });

  it('counts a date-only UNTIL as that whole day, written in UTC', () => {
    // 23:59:59 on Dec 18 in New York is 04:59:59Z on Dec 19.
    expect(normalizeRule('FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261218', NY)).toBe('RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261219T045959Z');
    expect(normalizeRule('FREQ=WEEKLY;UNTIL=2026-06-30', NY)).toBe('RRULE:FREQ=WEEKLY;UNTIL=20260701T035959Z');
    // Already in UTC: kept.
    expect(normalizeRule('FREQ=DAILY;UNTIL=20260201T150000Z', NY)).toBe('RRULE:FREQ=DAILY;UNTIL=20260201T150000Z');
  });

  it.each([
    ['no FREQ', 'BYDAY=MO', /FREQ is required/],
    ['an hourly repeat', 'FREQ=HOURLY', /DAILY, WEEKLY, MONTHLY or YEARLY/],
    ['an unknown part', 'FREQ=WEEKLY;BYHOUR=9', /BYHOUR isn't supported/],
    ['a part twice', 'FREQ=WEEKLY;FREQ=DAILY', /given twice/],
    ['COUNT and UNTIL', 'FREQ=DAILY;COUNT=3;UNTIL=20260301', /COUNT or UNTIL, not both/],
    ['a made-up day', 'FREQ=WEEKLY;BYDAY=MO,XX', /BYDAY=MO,XX isn't valid/],
    ['a numbered day on a weekly repeat', 'FREQ=WEEKLY;BYDAY=2TU', /needs FREQ=MONTHLY or YEARLY/],
    ['a sixth Friday', 'FREQ=MONTHLY;BYDAY=6FR', /out of range/],
    ['a day of the month on a weekly repeat', 'FREQ=WEEKLY;BYMONTHDAY=3', /can't go with FREQ=WEEKLY/],
    ['a zero interval', 'FREQ=DAILY;INTERVAL=0', /INTERVAL=0 isn't valid/],
    ['a date that does not exist', 'FREQ=DAILY;UNTIL=20260230', /isn't a date/],
    ['an end before the start', 'FREQ=DAILY;UNTIL=20260101', /before the first occurrence/],
    ['BYSETPOS on its own', 'FREQ=MONTHLY;BYSETPOS=1', /needs another BY part/],
    ['junk', 'every monday', /isn't KEY=VALUE/],
  ])('turns down %s', (_, rule, why) => {
    expect(() => normalizeRule(rule, NY)).toThrow(why);
  });
});

describe('buildRecurrence', () => {
  it('adds the dates to skip as an EXDATE at the start time, in the zone', () => {
    expect(buildRecurrence({ rule: 'FREQ=WEEKLY;BYDAY=MO;COUNT=10', except: ['2026-02-16', '2026-01-19', '2026-02-16'] }, NY)).toEqual([
      'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=10',
      'EXDATE;TZID=America/New_York:20260119T100000,20260216T100000',
    ]);
    expect(buildRecurrence({ rule: 'FREQ=DAILY' }, NY)).toEqual(['RRULE:FREQ=DAILY']);
  });

  it('turns down a skipped date that is not a date or comes before the start', () => {
    expect(() => buildRecurrence({ rule: 'FREQ=DAILY', except: ['next monday'] }, NY)).toThrow(/isn't a date/);
    expect(() => buildRecurrence({ rule: 'FREQ=DAILY', except: ['2026-01-05'] }, NY)).toThrow(/before the first occurrence/);
  });
});
