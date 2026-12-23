import { startOfWeek, type WeekStart } from '@/lib/week';

export const PERIODS = ['week', 'month', 'quarter', 'year'] as const;
export type Period = (typeof PERIODS)[number];

export const PERIOD_LABELS: Record<Period, string> = {
  week: 'Week',
  month: 'Month',
  quarter: 'Quarter',
  year: 'Year',
};

/** Inclusive 'YYYY-MM-DD' dates. */
export interface DateRange {
  start: string;
  end: string;
}

export function parsePeriod(value: string | undefined): Period {
  return PERIODS.find((p) => p === value) ?? 'week';
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
export const toDateStr = (d: Date) => `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDateStr = (s: string) => new Date(`${s}T00:00:00`);

/** The calendar period containing `date`. */
export function periodRange(date: string, period: Period, weekStart: WeekStart): DateRange {
  const d = parseDateStr(date);
  const year = d.getFullYear();
  if (period === 'week') {
    const start = startOfWeek(d, weekStart);
    return {
      start: toDateStr(start),
      end: toDateStr(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6)),
    };
  }
  const months = { month: 1, quarter: 3, year: 12 }[period];
  const first = Math.floor(d.getMonth() / months) * months;
  return { start: toDateStr(new Date(year, first, 1)), end: toDateStr(new Date(year, first + months, 0)) };
}

/** `date` moved by `n` periods, held to the end of a shorter month. */
export function shiftPeriod(date: string, period: Period, n: number): string {
  const d = parseDateStr(date);
  if (period === 'week') return toDateStr(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * n));
  const month = d.getMonth() + n * { month: 1, quarter: 3, year: 12 }[period];
  const lastDay = new Date(d.getFullYear(), month + 1, 0).getDate();
  return toDateStr(new Date(d.getFullYear(), month, Math.min(d.getDate(), lastDay)));
}

/** "December 13 – 19, 2026", "December 2026", "Oct – Dec 2026", "2026". */
export function periodTitle({ start, end }: DateRange, period: Period): string {
  const a = parseDateStr(start);
  const b = parseDateStr(end);
  const fmt = (d: Date, options: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-US', options);
  const year = b.getFullYear();
  if (period === 'year') return String(year);
  if (period === 'month') return fmt(a, { month: 'long', year: 'numeric' });
  if (period === 'quarter') return `${fmt(a, { month: 'short' })} – ${fmt(b, { month: 'short' })} ${year}`;
  if (a.getMonth() === b.getMonth()) return `${fmt(a, { month: 'long', day: 'numeric' })} – ${b.getDate()}, ${year}`;
  const short = { month: 'short', day: 'numeric' } as const;
  const startYear = a.getFullYear() === year ? '' : `, ${a.getFullYear()}`;
  return `${fmt(a, short)}${startYear} – ${fmt(b, short)}, ${year}`;
}

/** Every date in the range, in order. */
export function datesIn({ start, end }: DateRange): string[] {
  const dates: string[] = [];
  const d = parseDateStr(start);
  for (let s = start; s <= end; ) {
    dates.push(s);
    d.setDate(d.getDate() + 1);
    s = toDateStr(d);
  }
  return dates;
}

export const isWeekend = (date: string) => [0, 6].includes(parseDateStr(date).getDay());
