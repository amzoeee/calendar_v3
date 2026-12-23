'use client';

import { usePathname, useRouter } from 'next/navigation';
import type { EventRowLike } from '@/features/events/positionEvents';
import { useTodaySummary, type TagRows } from '@/features/today/useTodaySummary';
import { clockLabel } from '@/lib/clockLabel';
import type { SubtagDisplay } from '@/lib/tags';

const DAY_MIN = 24 * 60;
const pct = (min: number) => `${(min / DAY_MIN) * 100}%`;

/** Today's logged time as one 24-hour strip, with a shortcut to log the gap up to now. */
export default function TodaySoFar({ events, tags, subtagDisplay }: { events: EventRowLike[]; tags: TagRows; subtagDisplay: SubtagDisplay }) {
  const summary = useTodaySummary(events, tags, subtagDisplay);
  const router = useRouter();
  const pathname = usePathname();
  if (!summary) return null;
  const { gap } = summary;

  const logGap = (startMin: number) => {
    const view = pathname.startsWith('/weekly') ? 'weekly' : 'calendar';
    router.push(`/${view}/${summary.today}?log=${startMin}&at=${Date.now()}`);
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
        <div className="absolute -inset-y-0.5 w-0.5 bg-primary" style={{ left: pct(summary.nowMin) }} />
      </div>
      {gap && (
        <button
          type="button"
          onClick={() => logGap(gap.startMin)}
          className="w-full h-9 rounded-lg border border-border bg-card text-sm font-medium hover:bg-secondary transition cursor-pointer"
        >
          Log {clockLabel(gap.startMin)} to now
        </button>
      )}
    </section>
  );
}
