// Deadline and reminder maths for tasks.
//
// Everything here works on the app's Pacific wall-clock strings, the same
// convention events use. Pure functions only — no DB, no cookies — so the
// server action and the edit dialog's live preview can share them.

import {
  shiftDateStr,
  dbStringToUtcMillis,
  dateToServerDbString,
  convertDbString,
  browserDatetimeToServerDbString,
  SERVER_TIMEZONE,
} from './timezone';
import { describeRrule } from './task-text/repeat';

/** A date-only deadline is stored at the end of its day so it still sorts. */
export const END_OF_DAY = '23:59';

export interface RemindPreset {
  label: string;
  /** Minutes before a timed deadline. */
  minutes?: number;
  /** Whole days before a date-only deadline, paired with a time of day. */
  days?: number;
}

// Offsets for a deadline that names a time. Elapsed time from the deadline.
export const TIMED_PRESETS: RemindPreset[] = [
  { label: 'At the deadline', minutes: 0 },
  { label: '10 minutes before', minutes: 10 },
  { label: '30 minutes before', minutes: 30 },
  { label: '1 hour before', minutes: 60 },
  { label: '3 hours before', minutes: 180 },
  { label: '1 day before', minutes: 1440 },
  { label: '2 days before', minutes: 2880 },
  { label: '1 week before', minutes: 10080 },
];

// Offsets for a date-only deadline. Whole days, at a time you choose —
// "the day before at 6pm" rather than "1440 minutes before midnight".
export const DATED_PRESETS: RemindPreset[] = [
  { label: 'On the day', days: 0 },
  { label: '1 day before', days: 1 },
  { label: '2 days before', days: 2 },
  { label: '1 week before', days: 7 },
];

export const DEFAULT_REMIND_TIME = '09:00';

export interface RemindUnit {
  /** Singular; the picker adds the "s". */
  label: string;
  /** How many of the offset's base unit (minutes or days) one of these is. */
  size: number;
}

// Custom offsets, in the same base unit as the presets for each deadline shape.
// No months: a month has no fixed length in either base unit.
export const TIMED_UNITS: RemindUnit[] = [
  { label: 'minute', size: 1 },
  { label: 'hour', size: 60 },
  { label: 'day', size: 1440 },
  { label: 'week', size: 10080 },
];

export const DATED_UNITS: RemindUnit[] = [
  { label: 'day', size: 1 },
  { label: 'week', size: 7 },
];

/** An offset in the largest unit that divides it evenly, so 120 reads as 2 hours. */
export function splitOffset(offset: number, units: RemindUnit[]): { amount: number; unit: RemindUnit } {
  for (let i = units.length - 1; i > 0; i--) {
    if (offset > 0 && offset % units[i].size === 0) {
      return { amount: offset / units[i].size, unit: units[i] };
    }
  }
  return { amount: offset, unit: units[0] };
}

/**
 * The stored (Pacific) reminder time of day, as `timeZone` reads it on the
 * deadline's own date — the inverse of how it was saved.
 *
 * Saving converted the typed time on the deadline's local date, which can land
 * on the Pacific day before or after. Exactly one of those three Pacific dates
 * maps back onto the deadline's local date.
 */
export function localRemindTime(pacificTime: string, dueDatetime: string, timeZone: string): string {
  const localDue = convertDbString(dueDatetime, SERVER_TIMEZONE, timeZone).slice(0, 10);
  for (const shift of [0, -1, 1]) {
    const local = convertDbString(
      `${shiftDateStr(localDue, shift)} ${pacificTime}:00`,
      SERVER_TIMEZONE,
      timeZone
    );
    if (local.startsWith(localDue)) return local.slice(11, 16);
  }
  return pacificTime;
}

/**
 * When a reminder should fire, as a wall-clock string in the same timezone as
 * `dueDatetime`.
 *
 * The two offset shapes are computed differently on purpose:
 *
 * - **Days** are calendar arithmetic. "One day before at 6pm" means the
 *   previous date at six, so the date is stepped and the clock time is stapled
 *   on untouched. Computing it as 1440 minutes of elapsed time lands an hour
 *   out either side of a DST change — for a deadline late on a 25-hour day it
 *   lands on the wrong date entirely. The stepping happens on the viewer's
 *   calendar (`timeZone`), since that's whose "day before" it is.
 * - **Minutes** are elapsed time, which is what "30 minutes before" means, so
 *   that one converts to an instant, subtracts, and converts back.
 */
export function computeRemindAt(
  dueDatetime: string | null,
  offsetMinutes: number | null,
  offsetDays: number | null,
  timeOfDay: string | null,
  timeZone: string
): string | null {
  if (!dueDatetime) return null;

  if (offsetDays != null && timeOfDay) {
    const localDue = convertDbString(dueDatetime, SERVER_TIMEZONE, timeZone).slice(0, 10);
    const localTime = localRemindTime(timeOfDay, dueDatetime, timeZone);
    return browserDatetimeToServerDbString(
      `${shiftDateStr(localDue, -offsetDays)}T${localTime}`,
      timeZone
    );
  }

  if (offsetMinutes != null) {
    const ms = dbStringToUtcMillis(dueDatetime) - offsetMinutes * 60_000;
    return dateToServerDbString(new Date(ms));
  }

  return null;
}

export type DueState = 'overdue' | 'today' | 'soon' | 'later';

/**
 * How urgent a deadline is, judged in the viewer's own day boundaries.
 * `todayStr` and `dueDateStr` are both "YYYY-MM-DD" as the viewer sees them.
 */
export function dueState(dueDateStr: string, todayStr: string): DueState {
  if (dueDateStr < todayStr) return 'overdue';
  if (dueDateStr === todayStr) return 'today';
  if (dueDateStr <= shiftDateStr(todayStr, 2)) return 'soon';
  return 'later';
}

/**
 * A deadline as a person would say it: the time alone when it's today, a
 * weekday when it's inside the coming week, otherwise a date. `due` is a real
 * instant, so its getters already read in the viewer's timezone.
 */
export function formatDue(due: Date, hasTime: boolean, now: Date): string {
  const sameDay = due.toDateString() === now.toDateString();
  const time = due.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  if (sameDay) return hasTime ? time : 'Today';

  const days = Math.round(
    (new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime() -
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
      86_400_000
  );

  const label =
    days === 1
      ? 'Tomorrow'
      : days === -1
        ? 'Yesterday'
        : days > 1 && days < 7
          ? due.toLocaleDateString([], { weekday: 'short' })
          : due.toLocaleDateString([], { month: 'short', day: 'numeric' });

  return hasTime ? `${label}, ${time}` : label;
}

/** Frequencies a task can repeat on, and the RRULE each one produces. */
export const REPEAT_OPTIONS: { label: string; rrule: string | null }[] = [
  { label: 'Does not repeat', rrule: null },
  { label: 'Every day', rrule: 'FREQ=DAILY;INTERVAL=1' },
  { label: 'Every week', rrule: 'FREQ=WEEKLY;INTERVAL=1' },
  { label: 'Every 2 weeks', rrule: 'FREQ=WEEKLY;INTERVAL=2' },
  { label: 'Every month', rrule: 'FREQ=MONTHLY;INTERVAL=1' },
  { label: 'Every year', rrule: 'FREQ=YEARLY;INTERVAL=1' },
];

export function repeatLabel(rrule: string | null): string | null {
  if (!rrule) return null;
  const preset = REPEAT_OPTIONS.find((o) => o.rrule === rrule)?.label;
  if (preset) return preset;
  // Rules typed as text ("every 3rd fri") have no preset of their own.
  const words = describeRrule(rrule);
  return words ? words[0].toUpperCase() + words.slice(1) : 'Repeats';
}

const FREQ_UNITS: Record<string, string> = {
  DAILY: 'day',
  WEEKLY: 'week',
  MONTHLY: 'month',
  YEARLY: 'year',
};

/**
 * What postponing a repeating task by one cycle will do, in the rule's own
 * terms: "+1 week" for a weekly task, "+2 weeks" for a fortnightly one.
 *
 * Read out of the rule rather than looked up in REPEAT_OPTIONS, so a rule this
 * app's picker can't produce — an imported one, or a future custom interval —
 * still gets a label that says what will happen. Null when the frequency isn't
 * one that maps to a plain unit, which is the caller's cue to offer nothing
 * rather than to guess.
 */
export function postponeLabel(rrule: string | null): string | null {
  if (!rrule) return null;

  const parts: Record<string, string> = {};
  for (const part of rrule.split(';')) {
    const [key, value] = part.split('=');
    if (value != null) parts[key.trim().toUpperCase()] = value.trim();
  }

  const unit = FREQ_UNITS[parts.FREQ?.toUpperCase() ?? ''];
  if (!unit) return null;

  const interval = Number(parts.INTERVAL ?? 1);
  if (!Number.isInteger(interval) || interval < 1) return null;

  return `+${interval} ${unit}${interval === 1 ? '' : 's'}`;
}

/**
 * Substitute a rolling task's counter into its title.
 *
 * The stored title keeps the `{n}` placeholder — it's the template, and
 * editing the task should show what will carry forward — so the substitution
 * happens only at display time.
 */
export function displayTitle(title: string, counter: number | null): string {
  if (counter == null) return title;
  return title.replace(/\{n\}/g, String(counter));
}
