import { describe, expect, it } from 'vitest';
import { reviewDays, withSelection } from './reviewRows';

// Tests run in UTC, eight hours ahead of the stored Pacific times.
const events = [
  { id: 1, title: 'Gym', startDatetime: '2026-12-16 08:00:00', endDatetime: '2026-12-16 09:00:00', tag: 'exercise' },
  { id: 2, title: 'AP Calc', startDatetime: '2026-12-16 10:00:00', endDatetime: '2026-12-16 11:00:00', tag: null },
  { id: 3, title: 'Gym', startDatetime: '2026-12-17 08:00:00', endDatetime: '2026-12-17 09:00:00', tag: null },
];
const ids = (options: Partial<Parameters<typeof reviewDays>[1]>) =>
  reviewDays(events, { filter: 'all', query: '', selected: new Set(), ...options }).map((d) => [d.label, d.rows.map((r) => r.id)]);

describe('reviewDays', () => {
  it('groups by day', () => {
    expect(ids({})).toEqual([
      ['Wednesday, December 16', [1, 2]],
      ['Thursday, December 17', [3]],
    ]);
  });

  it('filters by title, tag and selection, dropping empty days', () => {
    expect(ids({ query: ' gym ' })).toHaveLength(2);
    expect(ids({ filter: 'untagged', query: 'calc' })).toEqual([['Wednesday, December 16', [2]]]);
    expect(ids({ filter: 'selected', selected: new Set([3]) })).toEqual([['Thursday, December 17', [3]]]);
  });
});

describe('withSelection', () => {
  it('adds and removes without changing the original', () => {
    const before = new Set([1]);
    expect([...withSelection(before, [2, 3], true)]).toEqual([1, 2, 3]);
    expect([...withSelection(before, [1], false)]).toEqual([]);
    expect([...before]).toEqual([1]);
  });
});
