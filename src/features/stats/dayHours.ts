import { coveredMinutes } from '@/lib/coveredMinutes';
import { dayStrOfInstant, dbStringToUtcMillis, instantForWallClock, shiftDateStr } from '@/lib/timezone';

export const UNTAGGED = 'Untagged';

export interface StatsEvent {
  title: string;
  tag: string | null;
  startDatetime: string;
  endDatetime: string;
}

/** The part of an event inside one day, in minutes since that day's midnight. */
export interface DaySegment {
  title: string;
  tag: string;
  startMin: number;
  endMin: number;
}

export type Hours = Record<string, number>;

/**
 * Events cut at midnight in `timeZone`, by day. Only days between `from` and
 * `to` are returned, and days without events are left out.
 */
export function segmentsByDay(
  events: StatsEvent[],
  from: string,
  to: string,
  timeZone: string,
): Record<string, DaySegment[]> {
  const midnights = new Map<string, number>();
  const midnight = (day: string) => {
    let ms = midnights.get(day);
    if (ms === undefined) midnights.set(day, (ms = instantForWallClock(`${day}T00:00`, timeZone)));
    return ms;
  };

  const byDay: Record<string, DaySegment[]> = {};
  for (const ev of events) {
    const startMs = dbStringToUtcMillis(ev.startDatetime);
    const endMs = dbStringToUtcMillis(ev.endDatetime);
    const firstDay = dayStrOfInstant(startMs, timeZone);
    for (let day = firstDay < from ? from : firstDay; day <= to && midnight(day) < endMs; day = shiftDateStr(day, 1)) {
      const dayStart = midnight(day);
      const start = Math.max(startMs, dayStart);
      const end = Math.min(endMs, midnight(shiftDateStr(day, 1)));
      if (end <= start) continue;
      (byDay[day] ??= []).push({
        title: ev.title,
        tag: ev.tag || UNTAGGED,
        startMin: Math.round((start - dayStart) / 60_000),
        endMin: Math.round((end - dayStart) / 60_000),
      });
    }
  }
  return byDay;
}

export const sumHours = (hours: Hours) => Object.values(hours).reduce((a, b) => a + b, 0);

/** Hours with anything logged across `days`. Unlike the sum of tags, overlaps count once. */
export function loggedHours(byDay: Record<string, DaySegment[]>, days: string[]): number {
  return days.reduce((sum, day) => sum + coveredMinutes(byDay[day] ?? []), 0) / 60;
}

/** Hours per tag across `days`. */
export function hoursByTag(byDay: Record<string, DaySegment[]>, days: string[]): Hours {
  const hours: Hours = {};
  for (const day of days) {
    for (const s of byDay[day] ?? []) hours[s.tag] = (hours[s.tag] ?? 0) + (s.endMin - s.startMin) / 60;
  }
  return hours;
}

/** "7.5h", "12h". */
export function formatHours(h: number): string {
  return `${Math.round(h * 10) / 10}h`;
}
