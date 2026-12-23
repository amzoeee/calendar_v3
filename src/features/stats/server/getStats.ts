import { and, eq, gt, lt } from 'drizzle-orm';
import { db } from '@/db';
import { events } from '@/db/schema';
import { shiftDateStr } from '@/lib/timezone';
import type { WeekStart } from '@/lib/week';
import { hoursByTag, loggedHours, segmentsByDay, type DaySegment, type Hours } from '../dayHours';
import { datesIn, isWeekend, periodRange, shiftPeriod, type DateRange, type Period } from '../period';
import { MAX_TREND_WEEKS } from '../trend';

/** Hours in one week or month. `start` is its first day. */
export interface HoursSpan {
  start: string;
  hours: Hours;
  /** Hours logged, overlaps counted once. */
  total: number;
}

export interface StatsData {
  range: DateRange;
  /** Week and month: each day's events. */
  days: { date: string; segments: DaySegment[] }[] | null;
  /** Quarter by week, year by month. */
  spans: HoursSpan[] | null;
  hours: Hours;
  loggedDays: number;
  /** The weeks up to the one being viewed, oldest first. */
  weeks: HoursSpan[];
}

export async function getStats({
  userId,
  date,
  period,
  weekStart,
  weekdaysOnly,
  today,
  timeZone,
}: {
  userId: number;
  date: string;
  period: Period;
  weekStart: WeekStart;
  weekdaysOnly: boolean;
  today: string;
  timeZone: string;
}): Promise<StatsData> {
  const range = periodRange(date, period, weekStart);
  const isCurrent = range.start <= today && today <= range.end;
  const lastWeek = periodRange(isCurrent ? today : range.end, 'week', weekStart);
  const firstWeekStart = shiftPeriod(lastWeek.start, 'week', 1 - MAX_TREND_WEEKS);

  const from = range.start < firstWeekStart ? range.start : firstWeekStart;
  const to = range.end > lastWeek.end ? range.end : lastWeek.end;

  // Stored times are Pacific and days are the viewer's, so fetch a day extra
  // each way and let segmentsByDay do the exact cut.
  const rows = await db
    .select({
      title: events.title,
      tag: events.tag,
      startDatetime: events.startDatetime,
      endDatetime: events.endDatetime,
    })
    .from(events)
    .where(
      and(
        eq(events.userId, userId),
        eq(events.isPending, 0),
        lt(events.startDatetime, `${shiftDateStr(to, 2)} 00:00:00`),
        gt(events.endDatetime, `${shiftDateStr(from, -1)} 00:00:00`),
      ),
    )
    .orderBy(events.startDatetime);

  const byDay = segmentsByDay(rows, from, to, timeZone);
  const visible = (r: DateRange) => datesIn(r).filter((d) => !weekdaysOnly || !isWeekend(d));
  const dates = visible(range);

  const span = (start: string, days: string[]): HoursSpan => ({
    start,
    hours: hoursByTag(byDay, days),
    total: loggedHours(byDay, days),
  });

  // Groups the period's days by the week or month they fall in.
  const spansBy = (unit: Period): HoursSpan[] => {
    const groups = new Map<string, string[]>();
    for (const d of dates) {
      const key = periodRange(d, unit, weekStart).start;
      groups.set(key, [...(groups.get(key) ?? []), d]);
    }
    return [...groups.values()].map((days) => span(days[0], days));
  };

  return {
    range,
    days:
      period === 'week' || period === 'month'
        ? dates.map((d) => ({ date: d, segments: byDay[d] ?? [] }))
        : null,
    spans: period === 'quarter' ? spansBy('week') : period === 'year' ? spansBy('month') : null,
    hours: hoursByTag(byDay, dates),
    loggedDays: dates.filter((d) => byDay[d]).length,
    weeks: Array.from({ length: MAX_TREND_WEEKS }, (_, i) => {
      const start = shiftPeriod(firstWeekStart, 'week', i);
      return span(start, visible(periodRange(start, 'week', weekStart)));
    }),
  };
}
