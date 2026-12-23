import { formatClockRange, formatDateInputValue, pacificDbStringToDate } from '@/lib/timezone';

export type ReviewFilter = 'all' | 'untagged' | 'selected';

interface StagedEvent {
  id: number;
  title: string;
  startDatetime: string;
  endDatetime: string;
  tag: string | null;
}

export interface ReviewRow {
  id: number;
  title: string;
  tag: string | null;
  time: string;
}

export interface ReviewDay {
  key: string;
  label: string;
  rows: ReviewRow[];
}

/** The staged events a filter and title search leave, by day. `events` must be in start order. */
export function reviewDays(
  events: StagedEvent[],
  { filter, query, selected }: { filter: ReviewFilter; query: string; selected: Set<number> },
): ReviewDay[] {
  const q = query.trim().toLowerCase();
  const days: ReviewDay[] = [];
  for (const e of events) {
    if (filter === 'untagged' && e.tag) continue;
    if (filter === 'selected' && !selected.has(e.id)) continue;
    if (!e.title.toLowerCase().includes(q)) continue;

    const start = pacificDbStringToDate(e.startDatetime);
    const key = formatDateInputValue(start);
    if (days.at(-1)?.key !== key) {
      days.push({ key, label: start.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }), rows: [] });
    }
    days.at(-1)!.rows.push({
      id: e.id,
      title: e.title,
      tag: e.tag,
      time: formatClockRange(start, pacificDbStringToDate(e.endDatetime)),
    });
  }
  return days;
}

/** `selected` with `ids` switched on or off. */
export function withSelection(selected: Set<number>, ids: number[], on: boolean): Set<number> {
  const next = new Set(selected);
  for (const id of ids) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}
