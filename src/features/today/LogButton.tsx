'use client';

import type { MinuteRange } from '@/features/events/dragCreate';
import type { EventRowLike } from '@/features/events/positionEvents';
import type { SubtagDisplay } from '@/lib/tags';
import { useTodaySummary, type TagRows } from './useTodaySummary';

/** Above the + on phones: logs from the end of the last event to now. */
export default function LogButton({
  events,
  tags,
  subtagDisplay,
  onLog,
}: {
  events: EventRowLike[];
  tags: TagRows;
  subtagDisplay: SubtagDisplay;
  onLog: (day: string, range: MinuteRange) => void;
}) {
  const summary = useTodaySummary(events, tags, subtagDisplay);
  const gap = summary?.gap;
  if (!gap) return null;
  return (
    <button
      type="button"
      onClick={() => onLog(summary.today, gap)}
      className="md:hidden absolute right-4 bottom-19.5 z-30 h-13 w-13 rounded-full bg-secondary border border-ring/60 text-[13px] font-semibold shadow-xl shadow-black/40 cursor-pointer"
    >
      Log
    </button>
  );
}
