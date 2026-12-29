import { shiftDateStr } from '@/lib/timezone';

export interface WhenFields {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
}

/** Whether an event ends the next day only because its end time is earlier than its start. */
export function isOvernight(w: WhenFields): boolean {
  return !!w.startDate && !!w.endDate && w.endDate === shiftDateStr(w.startDate, 1) && w.endTime < w.startTime;
}

const dayMs = (date: string) => Date.parse(`${date}T00:00:00Z`);

/**
 * `prev` with one field changed and the end date kept sensible: moving the
 * start date moves the end with it, and an end time earlier than the start
 * means the next day. `overnight` says the end date is ours to move back.
 */
export function changeWhen<T extends WhenFields>(
  prev: T,
  overnight: boolean,
  key: keyof WhenFields,
  value: string,
): { fields: T; overnight: boolean } {
  const next = { ...prev, [key]: value };
  if (key === 'endDate') return { fields: next, overnight: isOvernight(next) };

  if (key === 'startDate') {
    if (value && prev.startDate && prev.endDate) {
      const days = Math.round((dayMs(prev.endDate) - dayMs(prev.startDate)) / 86_400_000);
      next.endDate = shiftDateStr(value, days);
    }
    return { fields: next, overnight };
  }

  if (!next.startTime || !next.endTime || !next.startDate) return { fields: next, overnight };
  const wraps = next.endTime < next.startTime;
  if (wraps && next.endDate === next.startDate) {
    next.endDate = shiftDateStr(next.startDate, 1);
    return { fields: next, overnight: true };
  }
  if (!wraps && overnight) {
    next.endDate = next.startDate;
    return { fields: next, overnight: false };
  }
  return { fields: next, overnight };
}
