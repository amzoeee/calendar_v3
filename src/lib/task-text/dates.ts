// Date phrases: "fri 5pm", "tom", "next week", "in 3 days", "jan 27",
// "@sat". chrono-node reads the formal calendar dates ("jan 27", "12/20",
// "27th of january"); the Todoist-style shorthand chrono reads differently or
// not at all ("tom", "next fri", "this weekend", "mid jan") is matched here.

import { strict as chrono } from 'chrono-node';
import {
  addDays,
  addMonths,
  daysInMonth,
  monthDayOnOrAfter,
  nextWeekMonday,
  weekdayOnOrAfter,
  ymd,
} from './calendar';
import { COUNT, MONTH, WEEKDAY, countNumber, monthNumber, weekdayNumber } from './words';

/** Where "now" is on the writer's own calendar and clock. */
export interface Clock {
  today: string;
  /** Minutes since midnight. */
  minutes: number;
}

export function clockAt(now: number, timeZone: string): Clock {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(now))
      .map((p) => [p.type, p.value]),
  );
  return {
    today: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

export interface Due {
  /** "YYYY-MM-DD" in the writer's timezone. */
  date: string;
  /** "HH:MM", or null for a whole day. */
  time: string | null;
}

export interface Phrase {
  start: number;
  end: number;
  due: Due | null;
  asap: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

// ---------------------------------------------------------------- times

const PARTS_OF_DAY: Record<string, string> = {
  morning: '09:00',
  afternoon: '12:00',
  evening: '19:00',
  night: '22:00',
};

const TIME_SOURCES = [
  // 5pm, 5:30 pm, 5p
  `(?:at\\s+)?(?<h1>\\d{1,2})(?::(?<m1>\\d{2}))?\\s*(?<ap>am|pm|a|p)\\b`,
  // 17:30, 9:15
  `(?:at\\s+)?(?<h2>\\d{1,2}):(?<m2>\\d{2})\\b`,
  // at 5
  `at\\s+(?<h3>\\d{1,2})\\b(?![:/.])`,
  `(?:at\\s+)?(?<noon>noon|midday)\\b`,
  // "in the evening" and "this evening" stand alone; a bare "evening" only
  // counts next to a date ("fri evening"), or "evening walk" would be due tonight.
  `(?<lead>(?:in\\s+the|this)\\s+)?(?<part>morning|afternoon|evening|night)\\b`,
];

const TIME_AT = new RegExp(`\\b(?:${TIME_SOURCES.join('|')})`, 'iy');

export interface TimeMatch {
  end: number;
  time: string;
  /** A bare part of the day, which needs a date beside it to count. */
  weak: boolean;
}

/** A time starting exactly at `pos`. */
export function timeAt(scan: string, pos: number): TimeMatch | null {
  TIME_AT.lastIndex = pos;
  const match = TIME_AT.exec(scan);
  if (!match?.groups) return null;
  const g = match.groups;
  const end = pos + match[0].length;

  if (g.part) return { end, time: PARTS_OF_DAY[g.part.toLowerCase()], weak: !g.lead };
  if (g.noon) return { end, time: '12:00', weak: false };

  if (g.h1) {
    const hour = Number(g.h1);
    const minute = Number(g.m1 ?? 0);
    if (hour < 1 || hour > 12 || minute > 59) return null;
    const pm = g.ap.toLowerCase().startsWith('p');
    return { end, time: hhmm(((hour % 12) + (pm ? 12 : 0)) * 60 + minute), weak: false };
  }

  const hour = Number(g.h2 ?? g.h3);
  const minute = Number(g.m2 ?? 0);
  if (hour > 23 || minute > 59) return null;
  // No am/pm: 1-7 reads as the afternoon or evening, as people mean "at 5".
  const adjusted = hour >= 1 && hour <= 7 ? hour + 12 : hour;
  return { end, time: hhmm(adjusted * 60 + minute), weak: false };
}

// ---------------------------------------------------------------- dates

interface DateAtom {
  start: number;
  end: number;
  date: string | null;
  time: string | null;
  asap?: boolean;
}

type DateRule = {
  pattern: RegExp;
  /** `explicit` is set after an `@`, which skips the guesses about acronyms and names. */
  read: (m: RegExpExecArray, clock: Clock, original: string, explicit: boolean) => Omit<DateAtom, 'start' | 'end'> | null;
};

const lowercaseOnly = (m: RegExpExecArray, original: string, word: string) =>
  original.slice(m.index, m.index + m[0].length).includes(word);

const RULES: DateRule[] = [
  { pattern: /\basap\b/gi, read: () => ({ date: null, time: null, asap: true }) },
  { pattern: /\b(?:today|tod)\b/gi, read: (_m, c) => ({ date: c.today, time: null }) },
  { pattern: /\btonight\b/gi, read: (_m, c) => ({ date: c.today, time: PARTS_OF_DAY.night }) },
  {
    pattern: /\b(?:tomorrow|tmrw|tmr|tom)\b/gi,
    // "call Tom" is a person.
    read: (m, c, original, explicit) =>
      /^tom$/i.test(m[0]) && !explicit && !lowercaseOnly(m, original, 'tom') ? null : { date: addDays(c.today, 1), time: null },
  },
  {
    pattern: /\bnext\s+week\b/gi,
    read: (_m, c) => ({ date: nextWeekMonday(c.today), time: null }),
  },
  {
    pattern: new RegExp(`\\b(?:(next|this)\\s+)?(${WEEKDAY})\\b`, 'gi'),
    read: (m, c, _original, explicit) => {
      // "SAT prep" and "SUN" are acronyms, not days.
      if (!explicit && m[2].length <= 3 && m[2] === m[2].toUpperCase()) return null;
      const weekday = weekdayNumber(m[2]);
      // "next fri" is the Friday of next week, as Todoist reads it.
      const date =
        m[1]?.toLowerCase() === 'next'
          ? addDays(nextWeekMonday(c.today), weekday - 1)
          : weekdayOnOrAfter(c.today, weekday);
      return { date, time: null };
    },
  },
  {
    pattern: /\b(?:(this|next)\s+)?weekend\b/gi,
    read: (m, c) => {
      const saturday = weekdayOnOrAfter(c.today, 6);
      return { date: m[1]?.toLowerCase() === 'next' ? addDays(saturday, 7) : saturday, time: null };
    },
  },
  {
    pattern: /\b(?:end\s+of\s+(?:the\s+)?month|eom)\b/gi,
    read: (_m, c) => {
      const [y, mo] = c.today.split('-').map(Number);
      return { date: ymd(y, mo, daysInMonth(y, mo)), time: null };
    },
  },
  {
    pattern: new RegExp(`\\bmid[-\\s]?(${MONTH})\\b`, 'gi'),
    read: (m, c) => ({ date: monthDayOnOrAfter(c.today, monthNumber(m[1]), 15), time: null }),
  },
  {
    pattern: new RegExp(`\\bin\\s+(${COUNT})\\s+(day|week|month|year)s?\\b`, 'gi'),
    read: (m, c) => {
      const n = countNumber(m[1]);
      const unit = m[2].toLowerCase();
      const date =
        unit === 'day'
          ? addDays(c.today, n)
          : unit === 'week'
            ? addDays(c.today, 7 * n)
            : addMonths(c.today, unit === 'month' ? n : 12 * n);
      return { date, time: null };
    },
  },
  {
    pattern: new RegExp(`\\bin\\s+(${COUNT})\\s+(hour|hr|minute|min)s?\\b`, 'gi'),
    read: (m, c) => {
      const minutes = c.minutes + countNumber(m[1]) * (m[2].toLowerCase().startsWith('h') ? 60 : 1);
      return { date: addDays(c.today, Math.floor(minutes / 1440)), time: hhmm(minutes % 1440) };
    },
  },
];

// Fractions chrono would read as January and March dates.
const FRACTIONS = new Set(['1/2', '1/3', '2/3', '1/4', '3/4']);

/** "jan 27", "12/20", "27th of january", "jan 27 3pm", via chrono. */
function calendarDates(scan: string, clock: Clock, explicit: (start: number) => boolean): DateAtom[] {
  const [y, m, d] = clock.today.split('-').map(Number);
  const ref = { instant: new Date(Date.UTC(y, m - 1, d, Math.floor(clock.minutes / 60), clock.minutes % 60)), timezone: 0 };
  return chrono.parse(scan, ref).flatMap((result) => {
    const start = result.start;
    if (!start.isCertain('month') || !start.isCertain('day')) return [];
    if (FRACTIONS.has(result.text) && !explicit(result.index)) return [];
    const month = start.get('month')!;
    const day = start.get('day')!;
    // A date with no year is the next one to come, today included.
    const date = start.isCertain('year')
      ? ymd(start.get('year')!, month, day)
      : monthDayOnOrAfter(clock.today, month, day);
    const time = start.isCertain('hour') ? hhmm(start.get('hour')! * 60 + (start.get('minute') ?? 0)) : null;
    return [{ start: result.index, end: result.index + result.text.length, date, time }];
  });
}

function dateAtoms(scan: string, original: string, clock: Clock, explicit: (start: number) => boolean): DateAtom[] {
  const atoms: DateAtom[] = calendarDates(scan, clock, explicit);
  for (const rule of RULES) {
    for (const m of scan.matchAll(rule.pattern)) {
      const read = rule.read(m as RegExpExecArray, clock, original, explicit(m.index));
      if (read) atoms.push({ start: m.index, end: m.index + m[0].length, ...read });
    }
  }
  // Earliest first, longest first at the same spot, then drop overlaps.
  atoms.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: DateAtom[] = [];
  for (const atom of atoms) {
    if (kept.length && atom.start < kept[kept.length - 1].end) continue;
    kept.push(atom);
  }
  return kept;
}

/** Only whitespace or a comma between two parts of one phrase. */
const JOINER = /^[\s,]*$/;

/** A time standing alone is today's, or tomorrow's once it has passed. */
function dayForTime(time: string, clock: Clock): string {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m > clock.minutes ? clock.today : addDays(clock.today, 1);
}

/**
 * Every date phrase in `scan`: a date with an optional time on either side,
 * or a time alone. `scan` is the text with everything that isn't a candidate
 * (quotes, tags) blanked out, so indices line up with the original.
 * `explicit(start)` says whether a phrase starting there follows an `@`.
 */
export function findPhrases(
  scan: string,
  original: string,
  clock: Clock,
  explicit: (start: number) => boolean = () => false,
): Phrase[] {
  const phrases: Phrase[] = [];
  const atoms = dateAtoms(scan, original, clock, explicit);
  const used = (from: number, to: number) => phrases.some((p) => from < p.end && to > p.start);

  for (const atom of atoms) {
    if (atom.asap) {
      phrases.push({ start: atom.start, end: atom.end, due: null, asap: true });
      continue;
    }
    let { start, end } = atom;
    let time = atom.time;

    // A time after the date: "fri 5pm", "tom at noon".
    const gap = /^[\s,]*/.exec(scan.slice(end))![0].length;
    const after = timeAt(scan, end + gap);
    if (after && !atoms.some((a) => a.start >= end && a.start < after.end)) {
      time = after.time;
      end = after.end;
    } else if (!atom.time) {
      // Or before it: "5pm fri".
      const before = timeBefore(scan, start);
      if (before && !used(before.start, start)) {
        time = before.time;
        start = before.start;
      }
    }
    phrases.push({ start, end, due: { date: atom.date!, time }, asap: false });
  }

  // Times on their own.
  const timePattern = /\b(?:at\s+)?\d|\b(?:in\s+the|this)\s+\w|\b(?:at\s+)?(?:noon|midday)|\b(?:morning|afternoon|evening|night)\b/gi;
  for (const m of scan.matchAll(timePattern)) {
    const match = timeAt(scan, m.index);
    if (!match || (match.weak && !explicit(m.index)) || used(m.index, match.end)) continue;
    if (atoms.some((a) => a.start < match.end && a.end > m.index)) continue;
    phrases.push({ start: m.index, end: match.end, due: { date: dayForTime(match.time, clock), time: match.time }, asap: false });
  }

  return phrases.sort((a, b) => a.start - b.start);
}

/** The time that ends right before `pos`, if any. */
function timeBefore(scan: string, pos: number): { start: number; time: string } | null {
  const head = scan.slice(0, pos);
  const trimmed = head.replace(/[\s,]+$/, '');
  if (trimmed.length === head.length) return null;
  // Try every word start in the last few words; the longest match that ends
  // exactly at the joiner wins.
  for (const m of trimmed.matchAll(/\b\w/g)) {
    if (trimmed.length - m.index > 16) continue;
    const match = timeAt(scan, m.index);
    if (match && match.end === trimmed.length && JOINER.test(scan.slice(match.end, pos))) {
      return { start: m.index, time: match.time };
    }
  }
  return null;
}
