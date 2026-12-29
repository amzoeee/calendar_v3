'use client';

import { clockRangeLabel } from '@/lib/clockLabel';
import type { MinuteRange } from '../dragCreate';
import { contrastTextClass } from '../positionEvents';

/** The placeholder for an event being swept out or drafted, before it's saved. */
export default function DraftBlock({
  range,
  title,
  color,
  zoomLevel,
  density,
}: {
  range: MinuteRange;
  title?: string;
  color?: string;
  zoomLevel: number;
  density: 'day' | 'week';
}) {
  const heightPx = ((range.endMin - range.startMin) / 60) * zoomLevel;
  const text = color ? contrastTextClass(color) : 'bg-secondary text-foreground';
  const oneLine = heightPx < 40;
  // Laid out as EventBlock will be once it's saved.
  const day = density === 'day' ? 'md:px-3 md:flex md:gap-2.5' : '';
  return (
    <div
      data-draft-block
      className={`absolute left-px right-0.5 rounded-[7px] shadow-lg pointer-events-none px-2 ${day} text-xs overflow-hidden z-20 ${
        oneLine ? 'flex items-center gap-1.5 leading-none' : 'py-1.5 leading-snug'
      } ${text}`}
      style={{
        top: `${(range.startMin / 60) * zoomLevel + 1}px`,
        height: `${Math.max(heightPx - 2, 2)}px`,
        ...(color ? { backgroundColor: color } : {}),
      }}
    >
      <div className="font-semibold truncate">{title || 'New event'}</div>
      <div className="opacity-85 truncate">{clockRangeLabel(range.startMin, range.endMin)}</div>
    </div>
  );
}
