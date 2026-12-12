import { describe, expect, it } from 'vitest';
import { clockLabel, compareTodoRows, dayLabel, dueView } from './discord-todos-format';

const LA = 'America/Los_Angeles';

describe('clockLabel', () => {
  it('drops :00 and uses am/pm', () => {
    expect(clockLabel('09:00')).toBe('9am');
    expect(clockLabel('17:30')).toBe('5:30pm');
    expect(clockLabel('00:15')).toBe('12:15am');
    expect(clockLabel('12:00')).toBe('12pm');
  });
});

describe('dayLabel', () => {
  const today = '2026-12-12'; // a Saturday
  it.each([
    ['2026-12-12', 'Today'],
    ['2026-12-13', 'Tomorrow'],
    ['2026-12-11', 'Yesterday'],
    ['2026-12-18', 'Fri'],
    ['2026-12-19', 'Dec 19'],
    ['2026-12-03', 'Dec 3'],
    ['2027-01-27', 'Jan 27 2027'],
  ])('%s -> %s', (date, label) => {
    expect(dayLabel(date, today)).toBe(label);
  });
});

describe('dueView', () => {
  const task = (dueDatetime: string | null, dueHasTime = 0, dueAsap = 0) => ({ dueDatetime, dueHasTime, dueAsap });

  it('reads a Pacific deadline on the viewer’s own calendar', () => {
    // 22:00 Pacific on Friday is Saturday 15:00 in Tokyo.
    expect(dueView(task('2026-12-18 22:00:00', 1), 'Asia/Tokyo', '2026-12-13 10:00')).toEqual({
      label: 'Sat 3pm',
      overdue: false,
    });
  });

  it('calls a date-only deadline overdue only from the next day', () => {
    expect(dueView(task('2026-12-12 23:59:00'), LA, '2026-12-12 23:00')?.overdue).toBe(false);
    expect(dueView(task('2026-12-12 23:59:00'), LA, '2026-12-13 00:01')?.overdue).toBe(true);
  });

  it('calls a timed deadline overdue from its minute', () => {
    expect(dueView(task('2026-12-12 17:00:00', 1), LA, '2026-12-12 17:01')).toEqual({ label: 'Today 5pm', overdue: true });
  });

  it('shows ASAP and nothing for no deadline', () => {
    expect(dueView(task(null, 0, 1), LA, '2026-12-12 10:00')).toEqual({ label: 'ASAP', overdue: false });
    expect(dueView(task(null), LA, '2026-12-12 10:00')).toBeNull();
  });
});

describe('compareTodoRows', () => {
  const row = (over: Partial<Parameters<typeof compareTodoRows>[0]> = {}) => ({
    priority: 0,
    dueAsap: 0,
    dueDatetime: null,
    number: 1,
    ...over,
  });

  it('puts a ticked-off task back where its deadline and priority place it', () => {
    const rows = [
      row({ number: 2, dueDatetime: '2026-12-20 00:00:00' }),
      row({ number: null, dueDatetime: '2026-12-14 00:00:00' }),
      row({ number: 1, priority: 3 }),
    ];
    expect(rows.sort(compareTodoRows).map((r) => r.number)).toEqual([1, null, 2]);
  });

  it('lists a ticked-off task after an open one that ties with it', () => {
    expect([row({ number: null }), row({ number: 4 })].sort(compareTodoRows).map((r) => r.number)).toEqual([4, null]);
  });
});
