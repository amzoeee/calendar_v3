import { describe, expect, it } from 'vitest';
import {
  buildMatchIndex,
  buildSegments,
  columnOfDate,
  computeStats,
  hoursLabel,
  matchEvents,
  parseRange,
  rangeColumns,
  rangeSearch,
  sliceEvents,
  topTitles,
  type LifetimeEvents,
} from './lifetime';

describe('parseRange', () => {
  it('reads presets and custom dates', () => {
    expect(parseRange({})).toEqual({ kind: 'all' });
    expect(parseRange({ range: 'year' })).toEqual({ kind: 'year' });
    expect(parseRange({ from: '2026-08-16', to: '2026-10-28' })).toEqual({
      kind: 'custom',
      from: '2026-08-16',
      to: '2026-10-28',
    });
  });

  it('swaps reversed dates and ignores malformed ones', () => {
    expect(parseRange({ from: '2026-10-28', to: '2026-08-16' })).toEqual({
      kind: 'custom',
      from: '2026-08-16',
      to: '2026-10-28',
    });
    expect(parseRange({ from: '2026-8-16', to: '2026-10-28' })).toEqual({ kind: 'all' });
  });

  it('round-trips through rangeSearch', () => {
    const r = { kind: 'custom', from: '2026-01-02', to: '2026-03-04' } as const;
    const q = new URLSearchParams(rangeSearch(r));
    expect(parseRange(Object.fromEntries(q))).toEqual(r);
  });
});

describe('rangeColumns', () => {
  const today = columnOfDate('2026-10-28');

  it('runs all time from the first event to today', () => {
    expect(rangeColumns({ kind: 'all' }, columnOfDate('2025-09-07'), today)).toEqual({
      firstDay: columnOfDate('2025-09-07'),
      lastDay: today,
    });
  });

  it('starts this year on January 1', () => {
    expect(rangeColumns({ kind: 'year' }, columnOfDate('2025-09-07'), today)).toEqual({
      firstDay: columnOfDate('2026-01-01'),
      lastDay: today,
    });
  });

  it('clamps a custom end to today', () => {
    const r = { kind: 'custom', from: '2026-08-16', to: '2026-12-31' } as const;
    expect(rangeColumns(r, 0, today)).toEqual({ firstDay: columnOfDate('2026-08-16'), lastDay: today });
  });
});

describe('sliceEvents', () => {
  it('keeps events starting inside the range, with title and tag indices intact', () => {
    const data: LifetimeEvents = {
      titles: ['a', 'b'],
      tagNames: ['t'],
      ids: [1, 2, 3],
      starts: [0, 0, 0],
      durations: [10, 20, 30],
      titleIdx: [0, 1, 1],
      tagIdx: [0, -1, 0],
    };
    const sliced = sliceEvents(data, Int32Array.from([5, 6, 8]), 6, 8);
    expect(sliced.ids).toEqual([2, 3]);
    expect(sliced.durations).toEqual([20, 30]);
    expect(sliced.titleIdx).toEqual([1, 1]);
    expect(sliced.titles).toBe(data.titles);
  });
});

describe('stats and titles', () => {
  // Local times, so weekdays hold in any timezone.
  const at = (day: number, hour: number) => new Date(2026, 5, day, hour).getTime() / 60_000;
  // Mon Jun 1 and Tue Jun 2, 2026.
  const data: LifetimeEvents = {
    titles: ['Run', '[robotics] build', 'robotics'],
    tagNames: ['exercise', 'robotics'],
    ids: [10, 11, 12, 13],
    starts: [at(1, 8), at(1, 15), at(2, 8), at(2, 16)],
    durations: [30, 120, 60, 45],
    titleIdx: [0, 1, 0, 2],
    tagIdx: [0, 1, -1, 1],
  };
  const statsFor = (levels: Uint8Array) =>
    computeStats(data, buildSegments(data), levels, new Map(), 0, columnOfDate('2026-06-01'), columnOfDate('2026-06-02'));

  it('adds up minutes by the weekday events start on', () => {
    const levels = matchEvents(data, buildMatchIndex(data), { kind: 'title', title: 0, part: null, event: null });
    expect(statsFor(levels)?.weekdayMin).toEqual([0, 30, 60, 0, 0, 0, 0]);
  });

  it('matches a tag with its subtags, and untagged events as -1', () => {
    const index = buildMatchIndex(data);
    expect([...matchEvents(data, index, { kind: 'tag', tag: 0, subtags: [1] })]).toEqual([2, 2, 0, 2]);
    expect([...matchEvents(data, index, { kind: 'tag', tag: -1, subtags: [] })]).toEqual([0, 0, 2, 0]);
  });

  it('ranks titles by time under the tag most of it has', () => {
    expect(topTitles(data, () => true)).toEqual([
      { title: 1, min: 120, tag: 1 },
      { title: 0, min: 90, tag: -1 },
      { title: 2, min: 45, tag: 1 },
    ]);
    expect(topTitles(data, (e) => data.tagIdx[e] === 0)).toEqual([{ title: 0, min: 30, tag: 0 }]);
  });
});

describe('hoursLabel', () => {
  it('uses minutes under an hour, then hours', () => {
    expect([25, 59.6, 60, 150, 6000, 202_500].map(hoursLabel)).toEqual(['25m', '1h', '1h', '2.5h', '100h', '3,375h']);
  });
});
