// Repeats: "every mon", "every other tue starting mar 3", "every 2 weeks",
// "daily", "every 3rd friday". They become the RRULE strings the rolling
// recurrence already advances (src/lib/recurring.ts), plus the first due date.
//
// The rrule package's fromText was the first choice, but it reads none of the
// shorthand this needs ("every other tue", "every 3rd friday", "daily",
// "starting mar 3"), so the grammar is here.

import {
  addDays,
  isoWeekday,
  monthDayNumberOnOrAfter,
  monthDayOnOrAfter,
  nthWeekdayOfMonth,
  weekdayOnOrAfter,
} from './calendar';
import { timeAt, type Clock, type Phrase } from './dates';
import {
  COUNT,
  MONTH,
  ORDINAL,
  RRULE_DAYS,
  SHORT_DAYS,
  WEEKDAY,
  countNumber,
  monthNumber,
  ordinalNumber,
  weekdayNumber,
} from './words';

type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

interface Rule {
  freq: Freq;
  interval: number;
  /** WEEKLY on several days. */
  weekdays?: number[];
  /** WEEKLY on one day ("every fri"); `other` starts on the second one. */
  weekday?: number;
  other?: boolean;
  /** MONTHLY on the nth weekday; -1 is the last. */
  nth?: { n: number; weekday: number };
  /** MONTHLY on a day of the month. */
  monthDay?: number;
  /** YEARLY on a date. */
  yearly?: { month: number; day: number };
}

export interface RepeatMatch {
  start: number;
  end: number;
  rrule: string;
  /** The first due date and time. */
  date: string;
  time: string | null;
  /** Whether a start date was given, so a separate date phrase can't be. */
  started: boolean;
}

const UNIT_FREQ: Record<string, Freq> = { day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' };

type BodyRule = { pattern: RegExp; read: (m: RegExpExecArray) => Rule | null };

const sticky = (source: string) => new RegExp(source, 'iy');

const BODY: BodyRule[] = [
  {
    pattern: sticky(`(other\\s+)?(day|week|month|year|quarter)\\b`),
    read: (m) => {
      const n = m[1] ? 2 : 1;
      return m[2].toLowerCase() === 'quarter'
        ? { freq: 'MONTHLY', interval: 3 * n }
        : { freq: UNIT_FREQ[m[2].toLowerCase()], interval: n };
    },
  },
  {
    pattern: sticky(`(${COUNT})\\s+(day|week|month|year)s\\b`),
    read: (m) => {
      const n = countNumber(m[1]);
      return n >= 1 ? { freq: UNIT_FREQ[m[2].toLowerCase()], interval: n } : null;
    },
  },
  { pattern: sticky(`(?:week|work)days?\\b`), read: () => ({ freq: 'WEEKLY', interval: 1, weekdays: [1, 2, 3, 4, 5] }) },
  {
    pattern: sticky(`other\\s+(${WEEKDAY})\\b`),
    read: (m) => ({ freq: 'WEEKLY', interval: 2, weekday: weekdayNumber(m[1]), other: true }),
  },
  {
    pattern: sticky(`(${ORDINAL})\\s+(${WEEKDAY})\\b(?:\\s+of\\s+(?:the|every)\\s+month\\b)?`),
    read: (m) => ({ freq: 'MONTHLY', interval: 1, nth: { n: ordinalNumber(m[1]), weekday: weekdayNumber(m[2]) } }),
  },
  {
    pattern: sticky(`(${WEEKDAY})((?:(?:\\s*,\\s*|\\s+and\\s+|\\s*&\\s*)(?:${WEEKDAY}))*)\\b`),
    read: (m) => {
      const days = [m[1], ...(m[2].match(new RegExp(WEEKDAY, 'gi')) ?? [])].map(weekdayNumber);
      const unique = [...new Set(days)].sort();
      return unique.length === 1
        ? { freq: 'WEEKLY', interval: 1, weekday: unique[0] }
        : { freq: 'WEEKLY', interval: 1, weekdays: unique };
    },
  },
  {
    pattern: sticky(`(\\d{1,2})(?:st|nd|rd|th)\\b(?:\\s+of\\s+(?:the|every)\\s+month\\b)?`),
    read: (m) => {
      const day = Number(m[1]);
      return day >= 1 && day <= 31 ? { freq: 'MONTHLY', interval: 1, monthDay: day } : null;
    },
  },
  {
    pattern: sticky(`(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b|(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH})\\b`),
    read: (m) => {
      const month = monthNumber(m[1] ?? m[4]);
      const day = Number(m[2] ?? m[3]);
      return day >= 1 && day <= 31 ? { freq: 'YEARLY', interval: 1, yearly: { month, day } } : null;
    },
  },
];

const ADVERBS: Record<string, Rule> = {
  everyday: { freq: 'DAILY', interval: 1 },
  daily: { freq: 'DAILY', interval: 1 },
  weekly: { freq: 'WEEKLY', interval: 1 },
  biweekly: { freq: 'WEEKLY', interval: 2 },
  fortnightly: { freq: 'WEEKLY', interval: 2 },
  monthly: { freq: 'MONTHLY', interval: 1 },
  quarterly: { freq: 'MONTHLY', interval: 3 },
  yearly: { freq: 'YEARLY', interval: 1 },
  annually: { freq: 'YEARLY', interval: 1 },
};

const STARTING = sticky(`[\\s,]+(?:starting|start|from|beginning)\\s+(?:on\\s+|from\\s+)?`);

function toRrule(rule: Rule): string {
  const parts = [`FREQ=${rule.freq}`, `INTERVAL=${rule.interval}`];
  if (rule.weekdays) parts.push(`BYDAY=${rule.weekdays.map((d) => RRULE_DAYS[d]).join(',')}`);
  if (rule.nth) parts.push(`BYDAY=${rule.nth.n}${RRULE_DAYS[rule.nth.weekday]}`);
  if (rule.monthDay) parts.push(`BYMONTHDAY=${rule.monthDay}`);
  return parts.join(';');
}

/** The first date on or after `from` the rule lands on. */
function firstDate(rule: Rule, from: string, started: boolean): string {
  if (rule.weekdays) return rule.weekdays.map((d) => weekdayOnOrAfter(from, d)).sort()[0];
  if (rule.weekday) {
    const first = weekdayOnOrAfter(from, rule.weekday);
    // Todoist starts "every other fri" on the second Friday from now.
    return rule.other && !started ? addDays(first, 7) : first;
  }
  if (rule.nth) {
    let [year, month] = from.split('-').map(Number);
    for (let i = 0; i < 14; i++) {
      const date = nthWeekdayOfMonth(year, month, rule.nth.weekday, rule.nth.n);
      if (date && date >= from) return date;
      month += 1;
      if (month > 12) [year, month] = [year + 1, 1];
    }
  }
  if (rule.monthDay) return monthDayNumberOnOrAfter(from, rule.monthDay);
  if (rule.yearly) return monthDayOnOrAfter(from, rule.yearly.month, rule.yearly.day);
  return from;
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/**
 * The first repeat in `scan`. `phrases` are its date phrases, for "starting
 * mar 3". A bare "daily" or "monthly" only counts at the very end, so
 * "monthly report" stays a title.
 */
export function findRepeat(scan: string, clock: Clock, phrases: Phrase[]): RepeatMatch | null {
  const candidates = /\b(?:(every|ev)\s+|(everyday|daily|weekly|biweekly|fortnightly|monthly|quarterly|yearly|annually)\b)/gi;
  for (const m of scan.matchAll(candidates)) {
    let rule: Rule | null = null;
    let end = m.index + m[0].length;
    if (m[1]) {
      for (const body of BODY) {
        body.pattern.lastIndex = end;
        const match = body.pattern.exec(scan);
        rule = match ? body.read(match) : null;
        if (rule) {
          end += match![0].length;
          break;
        }
      }
    } else {
      rule = ADVERBS[m[2].toLowerCase()];
    }
    if (!rule) continue;

    const result = tail(scan, end, phrases);
    if (!m[1] && scan.slice(result.end).trim() !== '') continue;

    let date = firstDate(rule, result.start ?? clock.today, result.start != null);
    // "every day 9am" at 10am starts tomorrow, not overdue.
    if (result.start == null && date === clock.today && result.time && minutesOf(result.time) <= clock.minutes) {
      date = firstDate(rule, addDays(clock.today, 1), false);
    }
    return {
      start: m.index,
      end: result.end,
      rrule: toRrule(rule),
      date,
      time: result.time,
      started: result.start != null,
    };
  }
  return null;
}

/** An optional time and "starting <date>" after the repeat, in either order. */
function tail(scan: string, from: number, phrases: Phrase[]) {
  let end = from;
  let time: string | null = null;
  let start: string | null = null;

  const readTime = () => {
    const gap = /^[\s,]*/.exec(scan.slice(end))![0].length;
    const match = timeAt(scan, end + gap);
    if (match && time == null) {
      time = match.time;
      end = match.end;
    }
  };

  readTime();
  STARTING.lastIndex = end;
  const keyword = STARTING.exec(scan);
  if (keyword) {
    const at = end + keyword[0].length;
    const phrase = phrases.find((p) => p.start === at && p.due);
    if (phrase?.due) {
      start = phrase.due.date;
      time ??= phrase.due.time;
      end = phrase.end;
    }
  }
  readTime();
  return { end, time: time as string | null, start: start as string | null };
}

// ---------------------------------------------------------------- labels

const ORDINAL_LABELS: Record<number, string> = { 1: '1st', 2: '2nd', 3: '3rd', [-1]: 'last' };
const ordinal = (n: number) => ORDINAL_LABELS[n] ?? `${n}th`;
const MONTH_LABELS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * A repeat rule in words, lowercase: "every other tue", "every 3rd fri".
 * `due` ("YYYY-MM-DD"), when known, names the day a weekly or yearly rule
 * lands on. Null for a rule it can't put into words.
 */
export function describeRrule(rrule: string, due?: string | null): string | null {
  const parts: Record<string, string> = {};
  for (const part of rrule.split(';')) {
    const [key, value] = part.split('=');
    if (value != null) parts[key.trim().toUpperCase()] = value.trim().toUpperCase();
  }
  const n = Number(parts.INTERVAL ?? 1);
  if (!Number.isInteger(n) || n < 1) return null;
  const every = (unit: string) => (n === 1 ? `every ${unit}` : n === 2 ? `every other ${unit}` : `every ${n} ${unit}s`);
  const days = parts.BYDAY?.split(',') ?? [];

  switch (parts.FREQ) {
    case 'DAILY':
      return every('day');
    case 'WEEKLY': {
      if (days.join(',') === 'MO,TU,WE,TH,FR') return 'every weekday';
      if (days.length > 0) {
        const names = days.map((d) => SHORT_DAYS[RRULE_DAYS.indexOf(d)]);
        return names.includes(undefined as unknown as string) ? null : `every ${names.join(', ')}`;
      }
      return every(due ? SHORT_DAYS[isoWeekday(due)] : 'week');
    }
    case 'MONTHLY': {
      const nth = /^([+-]?\d)([A-Z]{2})$/.exec(days[0] ?? '');
      if (nth) return `every ${ordinal(Number(nth[1]))} ${SHORT_DAYS[RRULE_DAYS.indexOf(nth[2])]}`;
      if (parts.BYMONTHDAY && n === 1) return `every ${ordinal(Number(parts.BYMONTHDAY))}`;
      return n === 3 ? 'every quarter' : every('month');
    }
    case 'YEARLY':
      return n === 1 && due ? `every ${MONTH_LABELS[Number(due.slice(5, 7)) - 1]} ${Number(due.slice(8, 10))}` : every('year');
    default:
      return null;
  }
}

const DAY = RRULE_DAYS.slice(1).join('|');

/**
 * `rrule` in the form toRrule writes, or null when it isn't a rule this
 * grammar could have written. For rules from elsewhere: Claude, MCP clients.
 */
export function normalizeRrule(rrule: string): string | null {
  const parts = new Map<string, string>();
  for (const part of rrule.trim().replace(/^RRULE:/i, '').split(';')) {
    const [key, value, ...rest] = part.split('=');
    if (!key || value === undefined || rest.length) return null;
    parts.set(key.trim().toUpperCase(), value.trim().toUpperCase());
  }
  const freq = parts.get('FREQ');
  const interval = parts.get('INTERVAL') ?? '1';
  const byDay = parts.get('BYDAY');
  const byMonthDay = parts.get('BYMONTHDAY');
  if ([...parts.keys()].some((k) => !['FREQ', 'INTERVAL', 'BYDAY', 'BYMONTHDAY'].includes(k))) return null;
  if (!freq || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null;
  if (!/^[1-9]\d{0,2}$/.test(interval)) return null;
  if (byDay) {
    const weekly = new RegExp(`^(${DAY})(,(${DAY}))*$`).test(byDay);
    const nth = new RegExp(`^(-1|[1-5])(${DAY})$`).test(byDay);
    if (!(freq === 'WEEKLY' && weekly) && !(freq === 'MONTHLY' && nth)) return null;
  }
  if (byMonthDay && !(freq === 'MONTHLY' && /^([1-9]|[12]\d|3[01])$/.test(byMonthDay) && !byDay)) return null;
  const rule = [`FREQ=${freq}`, `INTERVAL=${interval}`, ...(byDay ? [`BYDAY=${byDay}`] : []), ...(byMonthDay ? [`BYMONTHDAY=${byMonthDay}`] : [])].join(';');
  return describeRrule(rule) ? rule : null;
}
