import { calculateOverlapColumns, type PositionedEvent } from '@/lib/overlap';
import {
  formatClockRange,
  formatClockTime,
  formatDateInputValue,
  formatEventTimeRange,
  formatTimeInputValue,
  dbStringToDate,
} from '@/lib/timezone';
import { eventTagColor, type SubtagDisplay } from '@/lib/tags';

export const UNTAGGED_COLOR = '#6b7280';

// The DB row shape both calendar views receive from the server.
export interface EventRowLike {
  id: number;
  startDatetime: string;
  endDatetime: string;
  title: string;
  description?: string | null;
  tag?: string | null;
  userId: number;
  recurrenceId?: string | null;
  rrule?: string | null;
  originalStart?: string | null;
  isPending: number;
}

/**
 * The events that touch `day` (local midnight), clipped to it and laid out in
 * overlap columns. Positions are in minutes, so zooming doesn't invalidate them.
 */
export function positionEventsForDay(
  events: EventRowLike[],
  day: Date,
  tags: Parameters<typeof eventTagColor>[0],
  subtagDisplay: SubtagDisplay
): PositionedEvent[] {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, 0).getTime();
  const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59).getTime();
  const processed: PositionedEvent[] = [];

  for (const ev of events) {
    const startDt = dbStringToDate(ev.startDatetime);
    const endDt = dbStringToDate(ev.endDatetime);

    const clippedStart = Math.max(startDt.getTime(), dayStart);
    const clippedEnd = Math.min(endDt.getTime(), dayEnd);
    if (clippedStart >= dayEnd || clippedEnd <= dayStart) continue;

    const startMin = new Date(clippedStart).getHours() * 60 + new Date(clippedStart).getMinutes();
    const endMin = new Date(clippedEnd).getHours() * 60 + new Date(clippedEnd).getMinutes();
    // Across the hour that repeats when clocks go back, the end can read earlier than the start.
    const duration = endMin > startMin ? endMin - startMin : Math.round((clippedEnd - clippedStart) / 60_000);

    processed.push({
      id: ev.id,
      startDatetime: ev.startDatetime,
      endDatetime: ev.endDatetime,
      title: ev.title,
      description: ev.description,
      tag: ev.tag,
      userId: ev.userId,
      recurrenceId: ev.recurrenceId,
      rrule: ev.rrule,
      originalStart: ev.originalStart,
      isPending: ev.isPending,
      top_position: startMin,
      height: duration,
      duration_minutes: duration,
      start_time: formatClockTime(startDt),
      end_time: formatClockTime(endDt),
      clock_range: formatClockRange(startDt, endDt),
      time_range: formatEventTimeRange(startDt, endDt),
      start_datetime_local: `${formatDateInputValue(startDt)}T${formatTimeInputValue(startDt)}`,
      end_datetime_local: `${formatDateInputValue(endDt)}T${formatTimeInputValue(endDt)}`,
      tag_color: eventTagColor(tags, ev.tag ?? null, subtagDisplay) || UNTAGGED_COLOR,
    });
  }

  return calculateOverlapColumns(processed);
}

/** Black or white text, whichever reads better on `hexColor`. */
export function contrastTextClass(hexColor: string): 'text-black' | 'text-white' {
  const hex = hexColor.replace('#', '');
  if (hex.length !== 6) return 'text-white';
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex.substring(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  // WCAG relative luminance; above 0.179 black has the higher contrast.
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? 'text-black' : 'text-white';
}

/** "12 AM", "1 PM" for an hour of the day. */
export function hourLabel(hour: number): string {
  return `${hour % 12 || 12} ${hour < 12 ? 'am' : 'pm'}`;
}
