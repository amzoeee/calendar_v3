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
}: {
  range: MinuteRange;
  title?: string;
  color?: string;
  zoomLevel: number;
}) {
  const heightPx = ((range.endMin - range.startMin) / 60) * zoomLevel;
  const text = color ? contrastTextClass(color) : 'text-primary-foreground';
  return (
    <div
      data-draft-block
      className={`absolute left-0 right-0.5 rounded border border-black/10 bg-primary/70 shadow-lg pointer-events-none px-1.5 py-0.5 overflow-hidden z-20 ${text}`}
      style={{
        top: `${(range.startMin / 60) * zoomLevel}px`,
        height: `${heightPx}px`,
        ...(color ? { backgroundColor: color } : {}),
      }}
    >
      <div className={`truncate leading-tight font-extrabold text-xs ${heightPx < 30 ? 'inline' : 'block'}`}>
        {title || '(no title)'}
      </div>
      <div className={`truncate text-[10px] font-bold opacity-90 ${heightPx < 30 ? 'inline ml-1' : 'block'}`}>
        {clockRangeLabel(range.startMin, range.endMin)}
      </div>
    </div>
  );
}
