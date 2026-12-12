// Day arithmetic on "YYYY-MM-DD" strings. A date phrase names a day on the
// writer's own calendar, so nothing here touches an instant or a timezone.

import { shiftDateStr } from '../timezone';

export { shiftDateStr as addDays };

/** 1 = Monday ... 7 = Sunday. */
export function isoWeekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
}

export function ymd(year: number, month: number, day: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The first `weekday` on or after `from`. */
export function weekdayOnOrAfter(from: string, weekday: number): string {
  return shiftDateStr(from, (weekday - isoWeekday(from) + 7) % 7);
}

/** Monday of the week after the one `date` is in. */
export function nextWeekMonday(date: string): string {
  return shiftDateStr(date, 8 - isoWeekday(date));
}

/**
 * The `nth` `weekday` of a month (1-5), or the last one for -1. Null when the
 * month has no fifth one.
 */
export function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number): string | null {
  if (nth === -1) {
    const last = ymd(year, month, daysInMonth(year, month));
    return shiftDateStr(last, -((isoWeekday(last) - weekday + 7) % 7));
  }
  const date = shiftDateStr(weekdayOnOrAfter(ymd(year, month, 1), weekday), (nth - 1) * 7);
  return Number(date.slice(5, 7)) === month ? date : null;
}

/** The next month/day on or after `from`, skipping years without it (Feb 29). */
export function monthDayOnOrAfter(from: string, month: number, day: number): string {
  let year = Number(from.slice(0, 4));
  for (let i = 0; i < 8; i++, year++) {
    if (day > daysInMonth(year, month)) continue;
    const date = ymd(year, month, day);
    if (date >= from) return date;
  }
  return ymd(year, month, day);
}

/** The next date on or after `from` whose day of the month is `day`. */
export function monthDayNumberOnOrAfter(from: string, day: number): string {
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  for (let i = 0; i < 24; i++) {
    if (day <= daysInMonth(year, month)) {
      const date = ymd(year, month, day);
      if (date >= from) return date;
    }
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return from;
}

/** `months` calendar months after `date`, clamped to the end of a short month. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return ymd(year, month, Math.min(d, daysInMonth(year, month)));
}
