import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const { createReminders, formatLength, parseLength } = createRequire(import.meta.url)('./remind.js');

describe('parseLength', () => {
  it('reads common lengths', () => {
    expect(parseLength('2h')).toEqual({ minutes: 120 });
    expect(parseLength('90m')).toEqual({ minutes: 90 });
    expect(parseLength('90')).toEqual({ minutes: 90 });
    expect(parseLength('1h30m')).toEqual({ minutes: 90 });
    expect(parseLength('1h 30m')).toEqual({ minutes: 90 });
    expect(parseLength('1.5h')).toEqual({ minutes: 90 });
    expect(parseLength('2 hours')).toEqual({ minutes: 120 });
    expect(parseLength('1d')).toEqual({ minutes: 1440 });
    expect(parseLength('365d')).toEqual({ minutes: 365 * 1440 });
    expect(parseLength('1w')).toEqual({ minutes: 7 * 1440 });
    expect(parseLength('2 weeks 3d')).toEqual({ minutes: 17 * 1440 });
    expect(parseLength('1hr30m')).toEqual({ minutes: 90 });
    expect(parseLength(' 45 MIN ')).toEqual({ minutes: 45 });
  });

  it('reads off', () => {
    expect(parseLength('off')).toEqual({ off: true });
    expect(parseLength('OFF')).toEqual({ off: true });
  });

  it('rejects junk and out-of-range lengths', () => {
    expect(parseLength('soon').error).toBeDefined();
    expect(parseLength('2x').error).toMatch(/unit/);
    expect(parseLength('2h and stuff').error).toBeDefined();
    expect(parseLength('0m').error).toMatch(/at least/);
    expect(parseLength('1e400d').error).toBeDefined();
    expect(parseLength('99999999999999999d').error).toMatch(/too long/);
  });
});

describe('formatLength', () => {
  it('writes the largest units that fit', () => {
    expect(formatLength(120)).toBe('2h');
    expect(formatLength(90)).toBe('1h 30m');
    expect(formatLength(45)).toBe('45m');
    expect(formatLength(1440 + 60)).toBe('1d 1h');
    expect(formatLength(7 * 1440)).toBe('1w');
    expect(formatLength(17 * 1440 + 30)).toBe('2w 3d 30m');
  });
});

describe('createReminders', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('fires after the length and again on the same interval', () => {
    const onFire = vi.fn();
    const reminders = createReminders(onFire);
    reminders.set('log', 'u1', 60, 'c1');

    vi.advanceTimersByTime(59 * 60_000);
    expect(onFire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(onFire).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60 * 60_000);
    expect(onFire).toHaveBeenCalledTimes(2);
  });

  it('adds up the time since the last reset across persistent pings', () => {
    const elapsed = [];
    const reminders = createReminders((reminder) => elapsed.push(reminder.elapsed));
    reminders.set('log', 'u1', 6 * 60, 'c1');

    vi.advanceTimersByTime(4 * 6 * 60 * 60_000);
    expect(elapsed.map(formatLength)).toEqual(['6h', '12h', '18h', '1d']);

    reminders.reset('log', 'u1', 'c1');
    vi.advanceTimersByTime(6 * 60 * 60_000);
    expect(elapsed.at(-1)).toBe(6 * 60);
  });

  it('writes the running total in minutes, hours, days and weeks', () => {
    const elapsed = [];
    const reminders = createReminders((reminder) => elapsed.push(reminder.elapsed));

    reminders.set('log', 'u1', 45, 'c1');
    vi.advanceTimersByTime(3 * 45 * 60_000);
    expect(elapsed.map(formatLength)).toEqual(['45m', '1h 30m', '2h 15m']);

    elapsed.length = 0;
    reminders.set('log', 'u1', 16 * 60, 'c1');
    vi.advanceTimersByTime(3 * 16 * 60 * 60_000);
    expect(elapsed.map(formatLength)).toEqual(['16h', '1d 8h', '2d']);

    elapsed.length = 0;
    reminders.clear('log', 'u1');
    reminders.set('fetch', 'u1', 3 * 1440, 'c1');
    vi.advanceTimersByTime(5 * 3 * 1440 * 60_000);
    expect(elapsed.map(formatLength)).toEqual(['3d', '6d', '1w 2d', '1w 5d', '2w 1d']);
  });

  it('restarts the countdown on reset, only from its own channel', () => {
    const onFire = vi.fn();
    const reminders = createReminders(onFire);
    reminders.set('log', 'u1', 60, 'c1');

    vi.advanceTimersByTime(50 * 60_000);
    reminders.reset('log', 'u1', 'other');
    reminders.reset('log', 'u1', 'c1');
    vi.advanceTimersByTime(50 * 60_000);
    expect(onFire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10 * 60_000);
    expect(onFire).toHaveBeenCalledTimes(1);
  });

  it('stops on clear and replaces on set', () => {
    const onFire = vi.fn();
    const reminders = createReminders(onFire);
    reminders.set('fetch', 'u1', 60, 'c1');
    reminders.set('fetch', 'u1', 120, 'c2');
    vi.advanceTimersByTime(60 * 60_000);
    expect(onFire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60 * 60_000);
    expect(onFire).toHaveBeenCalledWith(expect.objectContaining({ channelId: 'c2', minutes: 120 }));

    reminders.clear('fetch', 'u1');
    vi.advanceTimersByTime(10 * 120 * 60_000);
    expect(onFire).toHaveBeenCalledTimes(1);
    expect(reminders.get('fetch', 'u1')).toBeNull();
  });

  it('waits the whole length when it is longer than setTimeout allows', () => {
    const onFire = vi.fn();
    const reminders = createReminders(onFire);
    const day = 24 * 60 * 60_000;
    reminders.set('fetch', 'u1', 60 * 24 * 60, 'c1');

    vi.advanceTimersByTime(59 * day);
    expect(onFire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(day);
    expect(onFire).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(59 * day);
    expect(onFire).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(day);
    expect(onFire).toHaveBeenCalledTimes(2);
  });

  it('pings once when not persistent, until reset', () => {
    const onFire = vi.fn();
    const reminders = createReminders(onFire);
    reminders.set('log', 'u1', 60, 'c1', false);

    vi.advanceTimersByTime(10 * 60 * 60_000);
    expect(onFire).toHaveBeenCalledTimes(1);
    expect(onFire).toHaveBeenCalledWith(expect.objectContaining({ persistent: false }));

    reminders.reset('log', 'u1', 'c1');
    vi.advanceTimersByTime(59 * 60_000);
    expect(onFire).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10 * 60 * 60_000);
    expect(onFire).toHaveBeenCalledTimes(2);
  });

  it('keeps people and kinds apart', () => {
    const onFire = vi.fn();
    const reminders = createReminders(onFire);
    reminders.set('log', 'u1', 60, 'c1');
    reminders.set('fetch', 'u1', 30, 'c1');
    reminders.set('log', 'u2', 60, 'c2');
    reminders.clear('log', 'u1');
    vi.advanceTimersByTime(60 * 60_000);
    expect(onFire.mock.calls.map(([r]) => `${r.kind}:${r.userId}`).sort()).toEqual(['fetch:u1', 'fetch:u1', 'log:u2']);
  });
});
