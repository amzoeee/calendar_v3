import { describe, expect, it } from 'vitest';
import { formatHours, hoursByTag, loggedHours, segmentsByDay, UNTAGGED } from './dayHours';
import { wallClockToDbString } from '@/lib/timezone';

const LA = 'America/Los_Angeles';
const la = (time: string) => wallClockToDbString(time.replace(' ', 'T'), LA);
// Takes Pacific times.
const ev = (start: string, end: string, tag: string | null = 'sleep') => ({
  title: 'Event',
  tag,
  startDatetime: la(start),
  endDatetime: la(end),
});

describe('segmentsByDay', () => {
  it('cuts an event at midnight', () => {
    const byDay = segmentsByDay([ev('2026-12-16 23:00:00', '2026-12-17 07:30:00')], '2026-12-16', '2026-12-17', LA);
    expect(byDay['2026-12-16']).toMatchObject([{ startMin: 1380, endMin: 1440 }]);
    expect(byDay['2026-12-17']).toMatchObject([{ startMin: 0, endMin: 450 }]);
  });

  it('keeps only the days asked for', () => {
    const events = [ev('2026-12-12 23:00:00', '2026-12-13 01:00:00'), ev('2026-12-19 23:00:00', '2026-12-20 01:00:00')];
    expect(Object.keys(segmentsByDay(events, '2026-12-13', '2026-12-19', LA))).toEqual(['2026-12-13', '2026-12-19']);
  });

  it("uses the viewer's days, not Pacific ones", () => {
    const byDay = segmentsByDay([ev('2026-12-16 22:00:00', '2026-12-16 23:00:00')], '2026-12-16', '2026-12-17', 'America/New_York');
    expect(byDay).toMatchObject({ '2026-12-17': [{ startMin: 60, endMin: 120 }] });
  });

  it('leaves no empty piece on the day an event ends at midnight', () => {
    const byDay = segmentsByDay([ev('2026-12-16 22:00:00', '2026-12-17 00:00:00')], '2026-12-16', '2026-12-17', LA);
    expect(Object.keys(byDay)).toEqual(['2026-12-16']);
  });
});

it('segmentsByDay counts the hour that repeats when clocks go back', () => {
  // 12:30am PDT to 1:30am PST.
  const event = { title: 'Event', tag: null, startDatetime: '2026-11-01 07:30:00', endDatetime: '2026-11-01 09:30:00' };
  expect(loggedHours(segmentsByDay([event], '2026-11-01', '2026-11-01', LA), ['2026-11-01'])).toBe(2);
});

it('hoursByTag adds up tags and names untagged time', () => {
  const byDay = segmentsByDay(
    [ev('2026-12-16 00:00:00', '2026-12-16 07:30:00'), ev('2026-12-17 00:00:00', '2026-12-17 01:00:00'), ev('2026-12-17 02:00:00', '2026-12-17 03:00:00', null)],
    '2026-12-16',
    '2026-12-17',
    LA,
  );
  expect(hoursByTag(byDay, ['2026-12-16', '2026-12-17'])).toEqual({ sleep: 8.5, [UNTAGGED]: 1 });
  expect(hoursByTag(byDay, ['2026-12-16'])).toEqual({ sleep: 7.5 });
});

it('loggedHours counts overlapping events once', () => {
  const byDay = segmentsByDay(
    [ev('2026-12-16 09:00:00', '2026-12-16 12:00:00'), ev('2026-12-16 10:00:00', '2026-12-16 11:00:00'), ev('2026-12-16 11:30:00', '2026-12-16 13:00:00')],
    '2026-12-16',
    '2026-12-16',
    LA,
  );
  expect(loggedHours(byDay, ['2026-12-16', '2026-12-17'])).toBe(4);
});

it('formatHours drops a trailing .0', () => {
  expect([formatHours(12), formatHours(7.46)]).toEqual(['12h', '7.5h']);
});
