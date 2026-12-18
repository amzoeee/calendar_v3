'use client';

import { useMemo } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { positionEventsForDay, type EventRowLike } from '@/features/events/positionEvents';
import { summarizeDay } from '@/features/today/summarizeDay';
import { useMinuteClock } from '@/lib/useMinuteClock';
import type { SubtagDisplay } from '@/lib/tags';

const DAY_MIN = 24 * 60;

// "2:30pm", "9am".
function shortTime(min: number): string {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  const h12 = ((h + 11) % 12) + 1;
  return `${h12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

/** Today's logged time as one 24-hour strip, with a shortcut to log the gap up to now. */
export default function TodaySoFar({
  events,
  tags,
  subtagDisplay,
}: {
  events: EventRowLike[];
  tags: Parameters<typeof positionEventsForDay>[2];
  subtagDisplay: SubtagDisplay;
}) {
  const now = useMinuteClock();
  const router = useRouter();
  const pathname = usePathname();

  const summary = useMemo(() => {
    if (!now) return null;
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const spans = positionEventsForDay(
      events.filter((e) => !e.isPending),
      day,
      tags,
      subtagDisplay,
    ).map((e) => ({
      startMin: e.top_position ?? 0,
      endMin: (e.top_position ?? 0) + (e.height ?? 0),
      color: e.tag_color ?? '',
    }));
    return summarizeDay(spans, now.getHours() * 60 + now.getMinutes());
  }, [now, events, tags, subtagDisplay]);

  if (!now || !summary) return null;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const gapStart = summary.lastEndMin ?? 0;
  const pct = (min: number) => `${(min / DAY_MIN) * 100}%`;

  const logGap = () => {
    const view = pathname.startsWith('/weekly') ? 'weekly' : 'calendar';
    const today = now.toLocaleDateString('en-CA');
    router.push(`/${view}/${today}?log=${gapStart}&at=${Date.now()}`);
  };

  return (
    <section className="px-2 space-y-2.5" aria-label="Today so far">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold">Today so far</h2>
        <span className="text-sm text-muted-foreground">{(summary.loggedMin / 60).toFixed(1)}h</span>
      </div>
      <div className="relative h-2.5 rounded-full bg-card overflow-hidden">
        {summary.spans.map((s, i) => (
          <div
            key={i}
            className="absolute inset-y-0"
            style={{ left: pct(s.startMin), width: pct(s.endMin - s.startMin), backgroundColor: s.color }}
          />
        ))}
        <div className="absolute -inset-y-0.5 w-0.5 bg-primary" style={{ left: pct(nowMin) }} />
      </div>
      {nowMin - gapStart >= 5 && (
        <button
          type="button"
          onClick={logGap}
          className="w-full h-9 rounded-lg border border-border bg-card text-sm font-medium hover:bg-secondary transition cursor-pointer"
        >
          Log {shortTime(gapStart)} to now
        </button>
      )}
    </section>
  );
}
