// /remind-log and /remind-fetch: a timer per person that pings them when it
// runs out. A persistent one keeps pinging on the same interval until it's
// reset; otherwise it waits for the reset. `elapsed` is the minutes since the
// last reset, so repeat pings can say how long it's really been.

const MAX_DELAY_MS = 2 ** 31 - 1;

const UNITS = [
  [/^(w|wks?|weeks?)$/, 7 * 24 * 60],
  [/^(d|days?)$/, 24 * 60],
  [/^(h|hrs?|hours?)$/, 60],
  [/^(m|mins?|minutes?|)$/, 1],
];

/**
 * Reads "2h", "90m", "1h30m", "1.5h", "1d", "1w" or a bare number of minutes.
 * Returns { off: true }, { minutes }, or { error }.
 */
function parseLength(input) {
  const text = String(input).trim().toLowerCase();
  if (text === 'off') return { off: true };

  const parts = [...text.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]*)\s*/g)];
  if (parts.length === 0 || parts.map((part) => part[0]).join('') !== text.replace(/^\s+/, '')) {
    return { error: 'try something like `1w`, `1d`, `2h`, `1hr30m`, or `off`' };
  }

  let minutes = 0;
  for (const [, amount, unit] of parts) {
    const match = UNITS.find(([pattern]) => pattern.test(unit));
    if (!match) return { error: `don't know the unit \`${unit}\`, use m, h, d or w` };
    minutes += Number(amount) * match[1];
  }

  minutes = Math.round(minutes);
  if (minutes < 1) return { error: 'that has to be at least 1 minute' };
  if (!Number.isSafeInteger(minutes)) return { error: "that's too long" };
  return { minutes };
}

/** 150 -> "2h 30m", 1440 -> "1d", 10080 -> "1w". */
function formatLength(minutes) {
  const weeks = Math.floor(minutes / 10080);
  const days = Math.floor((minutes % 10080) / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  return [weeks && `${weeks}w`, days && `${days}d`, hours && `${hours}h`, mins && `${mins}m`].filter(Boolean).join(' ');
}

/**
 * Timers kept in memory; the app holds the settings so they can be re-armed
 * after a restart. `onFire(reminder)` is called each time one runs out.
 */
function createReminders(onFire) {
  const timers = new Map();
  const keyOf = (kind, userId) => `${kind}:${userId}`;

  // setTimeout overflows past ~24.8 days and fires at once, so longer waits go in steps.
  function wait(reminder, ms) {
    reminder.timeout = setTimeout(() => {
      if (ms > MAX_DELAY_MS) {
        wait(reminder, ms - MAX_DELAY_MS);
        return;
      }
      reminder.elapsed += reminder.minutes;
      if (reminder.persistent) arm(reminder);
      else reminder.timeout = null;
      onFire(reminder);
    }, Math.min(ms, MAX_DELAY_MS));
  }

  function arm(reminder) {
    clearTimeout(reminder.timeout);
    wait(reminder, reminder.minutes * 60_000);
  }

  return {
    set(kind, userId, minutes, channelId, persistent = true) {
      const key = keyOf(kind, userId);
      clearTimeout(timers.get(key)?.timeout);
      const reminder = { kind, userId, minutes, channelId, persistent, elapsed: 0 };
      timers.set(key, reminder);
      arm(reminder);
    },
    clear(kind, userId) {
      const key = keyOf(kind, userId);
      clearTimeout(timers.get(key)?.timeout);
      timers.delete(key);
    },
    get(kind, userId) {
      return timers.get(keyOf(kind, userId)) ?? null;
    },
    /** Restarts the timer, also after a one-off ping; a channel, when given, has to match. */
    reset(kind, userId, channelId = null) {
      const reminder = timers.get(keyOf(kind, userId));
      if (reminder && (channelId === null || reminder.channelId === channelId)) {
        reminder.elapsed = 0;
        arm(reminder);
      }
    },
  };
}

module.exports = { createReminders, formatLength, parseLength };
