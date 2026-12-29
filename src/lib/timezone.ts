import { clockLabel, clockRangeLabel } from '@/lib/clockLabel';

// Stored times are UTC, as "YYYY-MM-DD HH:MM:SS" strings: the format SQLite's
// CURRENT_TIMESTAMP writes, and one that sorts by time. A wall clock (what
// someone types or reads) only means something with a time zone, so every
// conversion between the two names one.

// Used when nobody's own zone is known.
export const DEFAULT_TIMEZONE = 'America/Los_Angeles';

// Constructing an Intl.DateTimeFormat is expensive — it dominated the cost of
// every date conversion here, and the calendar views convert two dates per
// event on each render. The instances are stateless and safe to reuse, so
// they're built once per (locale + options + timeZone) and cached.
const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(
  locale: string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  const key = `${locale}|${timeZone}|${options.hour ? 'dt' : 'd'}`;
  let dtf = formatterCache.get(key);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat(locale, { ...options, timeZone });
    formatterCache.set(key, dtf);
  }
  return dtf;
}

const DATE_TIME_PARTS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
};

const DATE_PARTS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
};

const DAY_MS = 24 * 60 * 60 * 1000;

function getOffsetMillis(utcMillis: number, timeZone: string): number {
  const dtf = getFormatter('en-US', timeZone, DATE_TIME_PARTS);
  const parts = dtf.formatToParts(new Date(utcMillis));
  const map: Record<string, string> = {};
  for (const part of parts) map[part.type] = part.value;
  const hour = map.hour === '24' ? 0 : Number(map.hour);
  const asUtc = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day), hour, Number(map.minute), Number(map.second));
  return asUtc - utcMillis;
}

// Every UTC instant a wall-clock "YYYY-MM-DDTHH:MM" in `timeZone` names, in
// order: two in the hour that repeats when clocks go back, otherwise one. A
// time skipped when clocks go forward reads as if they hadn't yet (RFC 5545),
// so 2:30 becomes 3:30.
export function instantsForWallClock(dateTimeLocal: string, timeZone: string): number[] {
  const [datePart, timePart] = dateTimeLocal.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute, second] = (timePart || '00:00').split(':').map(Number);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second || 0);

  // The offsets in force either side of any change near this time.
  const before = getOffsetMillis(asUtc - DAY_MS, timeZone);
  const after = getOffsetMillis(asUtc + DAY_MS, timeZone);
  if (before === after) return [asUtc - before];

  const valid = [before, after].filter((offset) => getOffsetMillis(asUtc - offset, timeZone) === offset);
  return (valid.length ? valid : [before]).map((offset) => asUtc - offset).sort((a, b) => a - b);
}

// UTC instant (ms) for a wall clock in `timeZone`; the first one if it repeats.
export function instantForWallClock(dateTimeLocal: string, timeZone: string): number {
  return instantsForWallClock(dateTimeLocal, timeZone)[0];
}

// A UTC instant as a "YYYY-MM-DD HH:MM:SS" wall clock in `timeZone`.
function wallClockOfInstant(utcMillis: number, timeZone: string): string {
  const dtf = getFormatter('en-CA', timeZone, DATE_TIME_PARTS);
  const parts = dtf.formatToParts(new Date(utcMillis));
  const map: Record<string, string> = {};
  for (const part of parts) map[part.type] = part.value;
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day} ${hour}:${map.minute}:${map.second}`;
}

// A "YYYY-MM-DDTHH:MM" wall clock in `timeZone` as a DB string.
export function wallClockToDbString(dateTimeLocal: string, timeZone: string): string {
  return dateToDbString(new Date(instantForWallClock(dateTimeLocal, timeZone || DEFAULT_TIMEZONE)));
}

// A DB string as a "YYYY-MM-DD HH:MM:SS" wall clock in `timeZone`.
export function dbStringToWallClock(dbString: string, timeZone: string): string {
  return wallClockOfInstant(dbStringToUtcMillis(dbString), timeZone);
}

// UTC instant (ms) of a DB string.
export function dbStringToUtcMillis(dbString: string): number {
  return Date.parse(`${dbString.replace(' ', 'T')}Z`);
}

// "YYYY-MM-DD" calendar day that a UTC instant falls on, as observed in `timeZone`.
export function dayStrOfInstant(ms: number, timeZone: string): string {
  return getFormatter('en-CA', timeZone, DATE_PARTS).format(new Date(ms));
}

// A DB string as a Date. Date getters report the host's local time, so in the
// browser they already read in the viewer's own timezone.
export function dbStringToDate(dbString: string): Date {
  return new Date(dbStringToUtcMillis(dbString));
}

export function dateToDbString(d: Date): string {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

// Add N calendar days to a "YYYY-MM-DD" string. Pure calendar arithmetic —
// no timezone involved, since a date-only string has no instant to convert.
export function shiftDateStr(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const ms = Date.UTC(year, month - 1, day) + days * 24 * 60 * 60 * 1000;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

// "YYYY-MM-DD" for `Date.now() + dayOffsetDays * 24h`, as observed in `timeZone`.
export function dateStrInTimeZone(timeZone: string, dayOffsetDays: number = 0): string {
  const ms = Date.now() + dayOffsetDays * 24 * 60 * 60 * 1000;
  return getFormatter('en-CA', timeZone, DATE_PARTS).format(new Date(ms));
}

// Detects the current browser's IANA timezone (e.g. "America/New_York").
export function getBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

// Every IANA zone the runtime knows, plus `extra` (stored zones it may not).
export function timeZoneOptions(extra: Iterable<string> = []): { value: string; label: string }[] {
  const zones = new Set(Intl.supportedValuesOf('timeZone'));
  for (const zone of extra) zones.add(zone);
  return [...zones].sort().map((zone) => ({ value: zone, label: zone }));
}

// "YYYY-MM-DD" date-input value for a Date, using the host's local getters.
export function formatDateInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// "HH:MM" time-input value for a Date, using the host's local getters.
export function formatTimeInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const minuteOfDay = (d: Date) => d.getHours() * 60 + d.getMinutes();

// "9:30am" in the host's local timezone.
export function formatClockTime(d: Date): string {
  return clockLabel(minuteOfDay(d));
}

// "9:30 – 11am". Both ends keep their am/pm when the range crosses midnight,
// so "1pm – 2pm" the next day doesn't read as one hour.
export function formatClockRange(start: Date, end: Date): string {
  if (start.toDateString() !== end.toDateString()) return `${formatClockTime(start)} – ${formatClockTime(end)}`;
  return clockRangeLabel(minuteOfDay(start), minuteOfDay(end));
}

// Human label for an event's time range, as observed in the host's local
// timezone. Same-day events read "10 – 11:30pm"; events that cross
// midnight carry a date on each end ("Aug 12 10pm – Aug 13 7am") so
// a copy of the event rendered on each day it spans is still unambiguous
// about when it actually starts and ends. No weekday — the agenda row already
// sits under a day header, so it would only cost width.
export function formatEventTimeRange(start: Date, end: Date): string {
  const time = formatClockTime;
  if (start.toDateString() === end.toDateString()) {
    return formatClockRange(start, end);
  }
  const dateLabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${dateLabel(start)} ${time(start)} – ${dateLabel(end)} ${time(end)}`;
}

// Add N hours to a DB string.
export function addHoursToDbString(dbString: string, hours: number): string {
  return dateToDbString(new Date(dbStringToUtcMillis(dbString) + hours * 60 * 60 * 1000));
}
