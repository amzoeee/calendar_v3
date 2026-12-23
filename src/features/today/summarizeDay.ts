import { coveredMinutes } from '@/lib/coveredMinutes';

export interface DaySpan {
  startMin: number;
  endMin: number;
  color: string;
}

export interface DaySummary {
  /** Spans clipped to `nowMin`, in start order. */
  spans: DaySpan[];
  /** Minutes covered by at least one span, overlaps counted once. */
  loggedMin: number;
  /** Where the latest span ends, or null if nothing is logged yet. */
  lastEndMin: number | null;
}

/** What's been logged so far today, as of `nowMin` minutes past midnight. */
export function summarizeDay(spans: DaySpan[], nowMin: number): DaySummary {
  const clipped = spans
    .filter((s) => s.startMin < nowMin)
    .map((s) => ({ ...s, endMin: Math.min(s.endMin, nowMin) }))
    .sort((a, b) => a.startMin - b.startMin);

  return {
    spans: clipped,
    loggedMin: coveredMinutes(clipped),
    lastEndMin: clipped.length ? Math.max(...clipped.map((s) => s.endMin)) : null,
  };
}
