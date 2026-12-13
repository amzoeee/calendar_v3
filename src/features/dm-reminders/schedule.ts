// When the bot's reminder DMs are due: task reminders and timed deadlines,
// Google Calendar events and the 9am overdue digest. Pure, so the timing
// rules can be tested without a database, Google or Discord.

import { clockLabel, dayLabel } from '@/lib/discord-todos-format';
import type { GoogleEvent } from '@/features/google-calendar/google';
import {
  browserDatetimeToServerDbString,
  dateToServerDbString,
  dayStrOfInstant,
  pacificDbStringToDate,
  shiftDateStr,
} from '@/lib/timezone';

/**
 * A reminder more than this late is skipped rather than sent, so a bot or
 * app that was down doesn't come back to a flood of stale DMs. Overdue
 * tasks still turn up in the next morning's digest.
 */
export const STALE_MS = 60 * 60 * 1000;

export const SNOOZE_MS = 60 * 60 * 1000;
/** "Tomorrow 9am" and the digest, in the person's own timezone. */
export const MORNING = '09:00';

/** Lead times Settings offers for calendar events, in minutes. Null is off. */
export const CALENDAR_LEAD_OPTIONS = [5, 10, 15, 30, 60] as const;
export const DEFAULT_CALENDAR_LEAD = 10;

// ------------------------------------------------------------------ tasks

export type TaskReminderReason = 'remind' | 'due';

export interface TaskTimes {
  id: number;
  /** Pacific wall clock, like every stored task time. */
  remindAt: string | null;
  dueDatetime: string | null;
  dueHasTime: number;
}

export interface TaskReminderCandidate {
  taskId: number;
  /** Each moment that has arrived, with the key that records it was sent. */
  moments: { reason: TaskReminderReason; key: string }[];
}

/** Keyed by the time itself, so a snoozed reminder or a repeat's next date is a new one. */
export const taskReminderKey = (taskId: number, reason: TaskReminderReason, at: string) =>
  `task:${taskId}:${reason}:${at}`;

/** Arrived, and not so long ago that it's stale. */
function arrived(at: string, nowMs: number): boolean {
  const ms = pacificDbStringToDate(at).getTime();
  return ms <= nowMs && nowMs - ms <= STALE_MS;
}

/**
 * Tasks with a reminder time or a timed deadline that has arrived within
 * the last hour. Date-only deadlines don't count: "due Friday" has no
 * moment to remind at, and the digest covers them once they pass.
 */
export function arrivedTaskReminders(rows: TaskTimes[], nowMs: number): TaskReminderCandidate[] {
  const out: TaskReminderCandidate[] = [];
  for (const row of rows) {
    const moments: TaskReminderCandidate['moments'] = [];
    if (row.remindAt && arrived(row.remindAt, nowMs)) {
      moments.push({ reason: 'remind', key: taskReminderKey(row.id, 'remind', row.remindAt) });
    }
    if (row.dueHasTime && row.dueDatetime && arrived(row.dueDatetime, nowMs)) {
      moments.push({ reason: 'due', key: taskReminderKey(row.id, 'due', row.dueDatetime) });
    }
    if (moments.length) out.push({ taskId: row.id, moments });
  }
  return out;
}

/**
 * The one DM to send for a task, given which of its moments were newly
 * claimed this poll: none, or one even when both arrived at once (a
 * reminder "at the deadline", or both passing while the bot was down).
 * The deadline wins, since it's the later and more pressing of the two.
 */
export function reasonToSend(newlyClaimed: TaskReminderReason[]): TaskReminderReason | null {
  if (newlyClaimed.includes('due')) return 'due';
  if (newlyClaimed.includes('remind')) return 'remind';
  return null;
}

/**
 * A short tag for a task's current deadline, carried on the DM's buttons.
 * A repeating task rolls on to its next date when completed, so a button
 * from an older DM must not act on the new occurrence. "0" with no deadline.
 */
export function occurrenceTag(dueDatetime: string | null): string {
  return dueDatetime ? Math.round(pacificDbStringToDate(dueDatetime).getTime() / 60_000).toString(36) : '0';
}

export type SnoozeAction = 'snooze' | 'tomorrow';

/**
 * Where a snoozed reminder moves to, as a Pacific wall-clock string: an hour
 * from now (to the next whole minute), or 9am tomorrow on the person's own
 * calendar. Only the reminder moves; the deadline stays.
 */
export function snoozedRemindAt(action: SnoozeAction, nowMs: number, timeZone: string): string {
  if (action === 'snooze') {
    const minute = 60_000;
    return dateToServerDbString(new Date(Math.ceil((nowMs + SNOOZE_MS) / minute) * minute));
  }
  const tomorrow = shiftDateStr(dayStrOfInstant(nowMs, timeZone), 1);
  return browserDatetimeToServerDbString(`${tomorrow}T${MORNING}`, timeZone);
}

// ------------------------------------------------------------------ wall clock

const wallClockFormatters = new Map<string, Intl.DateTimeFormat>();

/** "YYYY-MM-DD HH:MM" for an instant, in `timeZone`. */
export function wallClockIn(ms: number, timeZone: string): string {
  let format = wallClockFormatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    wallClockFormatters.set(timeZone, format);
  }
  return format.format(new Date(ms));
}

/** "4:30pm", or "Tomorrow 9am" when it isn't today, in `timeZone`. */
export function momentLabel(ms: number, nowMs: number, timeZone: string): string {
  const at = wallClockIn(ms, timeZone);
  const today = wallClockIn(nowMs, timeZone).slice(0, 10);
  const time = clockLabel(at.slice(11, 16));
  return at.slice(0, 10) === today ? time : `${dayLabel(at.slice(0, 10), today)} ${time}`;
}

// ------------------------------------------------------------------ calendar

export interface EventReminder {
  key: string;
  title: string;
  startMs: number;
  endMs: number;
  location: string | null;
  /** A Meet (or other video) link, when the event has one. */
  link: string | null;
}

export const eventReminderKey = (event: GoogleEvent, startMs: number) =>
  `event:${event.id}:${new Date(startMs).toISOString()}`;

function declined(event: GoogleEvent): boolean {
  return Boolean(event.attendees?.some((a) => a.self && a.responseStatus === 'declined'));
}

function videoLink(event: GoogleEvent): string | null {
  return (
    event.hangoutLink ??
    event.conferenceData?.entryPoints?.find((entry) => entry.entryPointType === 'video')?.uri ??
    null
  );
}

/**
 * Events whose reminder is due: `leadMinutes` or less before they start and
 * not started yet. All-day events, cancelled ones, ones the person declined
 * and working-location markers are skipped. Keyed by start time, so a moved
 * event is reminded again at its new time.
 */
export function eventsToRemind(events: GoogleEvent[], nowMs: number, leadMinutes: number): EventReminder[] {
  const out: EventReminder[] = [];
  for (const event of events) {
    if (!event.start.dateTime || !event.end.dateTime) continue;
    if (event.status === 'cancelled' || event.eventType === 'workingLocation' || declined(event)) continue;
    const startMs = Date.parse(event.start.dateTime);
    if (!(startMs - leadMinutes * 60_000 <= nowMs && nowMs < startMs)) continue;
    out.push({
      key: eventReminderKey(event, startMs),
      title: event.summary?.trim() || '(no title)',
      startMs,
      endMs: Date.parse(event.end.dateTime),
      location: event.location?.trim() || null,
      link: videoLink(event),
    });
  }
  return out;
}

/** "in 10 min", "in 1 hr", or "now" when under a minute away. */
export function startsIn(startMs: number, nowMs: number): string {
  const minutes = Math.round((startMs - nowMs) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `in ${hours} hr${rest ? ` ${rest} min` : ''}`;
}

/** "10am–10:30am" in `timeZone`, with the end's day added when it's another day. */
export function eventTimeLabel(startMs: number, endMs: number, timeZone: string): string {
  const start = wallClockIn(startMs, timeZone);
  const end = wallClockIn(endMs, timeZone);
  const endLabel = clockLabel(end.slice(11, 16));
  const sameDay = start.slice(0, 10) === end.slice(0, 10);
  return `${clockLabel(start.slice(11, 16))}–${sameDay ? endLabel : `${dayLabel(end.slice(0, 10), start.slice(0, 10))} ${endLabel}`}`;
}

// ------------------------------------------------------------------ digest

/**
 * The day whose 9am digest is due now in `timeZone`, or null outside
 * 9:00–9:59 there. Past 10 it's stale and that day's digest is skipped.
 */
export function digestDayDue(nowMs: number, timeZone: string): string | null {
  const local = wallClockIn(nowMs, timeZone);
  const hour = local.slice(11, 16);
  return hour >= MORNING && hour < '10:00' ? local.slice(0, 10) : null;
}

export const digestKey = (day: string) => `digest:${day}`;
