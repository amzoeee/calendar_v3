// Repeats for Google Calendar events: a standard RRULE (RFC 5545), checked
// and written the way Google stores it, plus dates to skip as an EXDATE.
// Errors say what's wrong in a sentence, since they go back to Claude.
//
// RFC 5545: https://www.rfc-editor.org/rfc/rfc5545#section-3.3.10
// Google: https://developers.google.com/workspace/calendar/api/concepts/events-calendars#recurring_events

import { instantForWallClock } from '@/lib/timezone';

export interface Repeat {
  /** An RRULE, with or without the "RRULE:" in front, e.g. "FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261218". */
  rule: string;
  /** Dates (YYYY-MM-DD) on which an occurrence is skipped. */
  except?: string[];
}

const FREQS = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
// In the order the rule is written back.
const KEYS = ['FREQ', 'INTERVAL', 'BYMONTH', 'BYMONTHDAY', 'BYDAY', 'BYSETPOS', 'WKST', 'COUNT', 'UNTIL'];
const MAX_COUNT = 1000;
const MAX_EXCEPT = 100;

const fail = (why: string): never => {
  throw new Error(`Repeat rule: ${why}`);
};

/** A real calendar date as YYYY-MM-DD, from YYYY-MM-DD or YYYYMMDD; null otherwise. */
function calendarDate(value: string): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(value);
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

/** A comma list of whole numbers, each passing `ok`. */
function numbers(key: string, value: string, ok: (n: number) => boolean): string {
  const list = value.split(',');
  if (!list.every((v) => /^[+-]?\d{1,3}$/.test(v) && ok(Number(v)))) fail(`${key}=${value} isn't valid.`);
  return list.map(Number).join(',');
}

/** "20261218T235959Z", from milliseconds. */
const utcStamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/**
 * Checks `rule` and returns it the way Google stores it: "RRULE:" and the
 * parts in a fixed order. `start` is the first occurrence's wall clock
 * (YYYY-MM-DDTHH:MM) in `timeZone`. An UNTIL given as a date counts that
 * whole day, written in UTC as the standard wants for timed events.
 */
export function normalizeRule(rule: string, start: { local: string; timeZone: string }): string {
  const parts = new Map<string, string>();
  for (const part of rule.trim().replace(/^RRULE:/i, '').split(';').filter(Boolean)) {
    const [rawKey, rawValue, ...rest] = part.split('=');
    const key = rawKey.trim().toUpperCase();
    const value = (rawValue ?? '').trim().toUpperCase();
    if (!value || rest.length) fail(`"${part}" isn't KEY=VALUE.`);
    if (!KEYS.includes(key)) fail(`${key} isn't supported. Use ${KEYS.join(', ')}.`);
    if (parts.has(key)) fail(`${key} is given twice.`);
    parts.set(key, value);
  }

  const freq = parts.get('FREQ') ?? fail('FREQ is required, e.g. FREQ=WEEKLY.');
  if (!FREQS.includes(freq)) fail(`FREQ=${freq} isn't supported. Google Calendar repeats DAILY, WEEKLY, MONTHLY or YEARLY.`);
  if (parts.has('COUNT') && parts.has('UNTIL')) fail('give COUNT or UNTIL, not both.');

  const out = new Map<string, string>([['FREQ', freq]]);
  for (const [key, value] of parts) {
    switch (key) {
      case 'INTERVAL':
        out.set(key, numbers(key, value, (n) => n >= 1 && n <= 999));
        break;
      case 'COUNT':
        out.set(key, numbers(key, value, (n) => n >= 1 && n <= MAX_COUNT));
        if (value.includes(',')) fail('COUNT takes one number.');
        break;
      case 'BYMONTH':
        out.set(key, numbers(key, value, (n) => n >= 1 && n <= 12));
        break;
      case 'BYMONTHDAY':
        if (freq === 'WEEKLY') fail('BYMONTHDAY can\'t go with FREQ=WEEKLY.');
        out.set(key, numbers(key, value, (n) => n !== 0 && Math.abs(n) <= 31));
        break;
      case 'BYSETPOS':
        out.set(key, numbers(key, value, (n) => n !== 0 && Math.abs(n) <= 366));
        break;
      case 'BYDAY': {
        for (const day of value.split(',')) {
          const m = /^([+-]?\d{1,2})?([A-Z]{2})$/.exec(day);
          if (!m || !DAYS.includes(m[2])) fail(`BYDAY=${value} isn't valid. Days are ${DAYS.join(', ')}, e.g. BYDAY=MO,WE or BYDAY=2TU.`);
          const nth = m![1] ? Number(m![1]) : null;
          if (nth !== null && !['MONTHLY', 'YEARLY'].includes(freq)) fail(`BYDAY=${day} (a numbered day) needs FREQ=MONTHLY or YEARLY.`);
          if (nth !== null && (nth === 0 || Math.abs(nth) > (freq === 'MONTHLY' ? 5 : 53))) fail(`BYDAY=${day} is out of range.`);
        }
        out.set(key, value);
        break;
      }
      case 'WKST':
        if (!DAYS.includes(value)) fail(`WKST=${value} isn't a day.`);
        out.set(key, value);
        break;
      case 'UNTIL': {
        const firstDay = start.local.slice(0, 10);
        const stamp = /^(\d{8})T(\d{6})Z$/.exec(value);
        if (stamp) {
          const day = calendarDate(stamp[1]) ?? fail(`UNTIL=${value} isn't a date.`);
          if (day < firstDay) fail(`UNTIL=${value} is before the first occurrence.`);
          out.set(key, value);
          break;
        }
        const day = calendarDate(value) ?? fail(`UNTIL=${value} isn't a date. Use YYYYMMDD.`);
        if (day < firstDay) fail(`UNTIL=${value} is before the first occurrence.`);
        out.set(key, utcStamp(instantForWallClock(`${day}T23:59:59`, start.timeZone)));
        break;
      }
    }
  }
  if (out.has('BYSETPOS') && ![...out.keys()].some((k) => k.startsWith('BY') && k !== 'BYSETPOS')) {
    fail('BYSETPOS needs another BY part, e.g. BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1.');
  }
  return 'RRULE:' + KEYS.filter((k) => out.has(k)).map((k) => `${k}=${out.get(k)}`).join(';');
}

/**
 * An event's `recurrence` lines: the rule, and an EXDATE with the skipped
 * dates at the event's start time in `timeZone`.
 */
export function buildRecurrence(repeat: Repeat, start: { local: string; timeZone: string }): string[] {
  const lines = [normalizeRule(repeat.rule, start)];
  const except = repeat.except ?? [];
  if (except.length > MAX_EXCEPT) fail(`at most ${MAX_EXCEPT} dates to skip.`);
  if (except.length) {
    const time = start.local.slice(11, 16).replace(':', '') + '00';
    const days = except.map((d) => {
      const day = calendarDate(d.trim()) ?? fail(`"${d}" in except isn't a date. Use YYYY-MM-DD.`);
      if (day < start.local.slice(0, 10)) fail(`${day} in except is before the first occurrence.`);
      return `${day.replace(/-/g, '')}T${time}`;
    });
    lines.push(`EXDATE;TZID=${start.timeZone}:${[...new Set(days)].sort().join(',')}`);
  }
  return lines;
}
