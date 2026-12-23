'use client';

import { useMemo } from 'react';
import { positionEventsForDay, type EventRowLike } from '@/features/events/positionEvents';
import type { SubtagDisplay } from '@/lib/tags';
import { useMinuteClock } from '@/lib/useMinuteClock';
import { summarizeDay, type DaySummary } from './summarizeDay';

// A shorter gap isn't worth logging.
const MIN_GAP_MIN = 5;

export type TagRows = Parameters<typeof positionEventsForDay>[2];

export interface TodaySummary extends DaySummary {
  today: string;
  nowMin: number;
  /** From the last event's end to now, or null when that's too short to log. */
  gap: { startMin: number; endMin: number } | null;
}

/** Today's logged time as of this minute. Null during server render and hydration. */
export function useTodaySummary(events: EventRowLike[], tags: TagRows, subtagDisplay: SubtagDisplay): TodaySummary | null {
  const now = useMinuteClock();

  return useMemo(() => {
    if (!now) return null;
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const spans = positionEventsForDay(events.filter((e) => !e.isPending), day, tags, subtagDisplay).map((e) => ({
      startMin: e.top_position ?? 0,
      endMin: (e.top_position ?? 0) + (e.height ?? 0),
      color: e.tag_color ?? '',
    }));
    const summary = summarizeDay(spans, nowMin);
    const startMin = summary.lastEndMin ?? 0;
    return {
      ...summary,
      today: now.toLocaleDateString('en-CA'),
      nowMin,
      gap: nowMin - startMin >= MIN_GAP_MIN ? { startMin, endMin: nowMin } : null,
    };
  }, [now, events, tags, subtagDisplay]);
}
