'use client';

import type { PositionedEvent } from '@/lib/overlap';
import { contrastTextClass, UNTAGGED_COLOR } from '../positionEvents';

// Below this an event has one line: its title, then when it starts, or its
// whole time where the day view has the width.
const ONE_LINE_PX = 40;
// Text shrinks to fit a short event, and is left out of one below MIN_TEXT_PX.
const FONT_PX = 12;
const MIN_TEXT_PX = 7;

/** An event drawn on a timeline column, positioned from its minutes and the zoom. */
export default function EventBlock({
  ev,
  zoomLevel,
  density,
  highlighted = false,
  selected = false,
  onOpen,
}: {
  ev: PositionedEvent;
  zoomLevel: number;
  density: 'day' | 'week';
  highlighted?: boolean;
  /** Open in the editor. */
  selected?: boolean;
  onOpen: (ev: PositionedEvent, e: React.MouseEvent) => void;
}) {
  const widthPercent = 100 / (ev.overlap_total || 1);
  const leftPercent = (ev.overlap_column || 0) * widthPercent;
  const topPx = ((ev.top_position || 0) / 60) * zoomLevel;
  const heightPx = ((ev.height || 0) / 60) * zoomLevel;
  const blockPx = Math.max(heightPx - 2, 2);
  const oneLine = heightPx < ONE_LINE_PX;
  const showText = blockPx >= MIN_TEXT_PX;
  // On desktop the day view is wide enough for the time beside the title.
  const inline = density === 'day' && !oneLine;

  const color = ev.tag_color || UNTAGGED_COLOR;
  // Pending events are see-through, so they sit on the page's own dark.
  const text = ev.isPending ? 'text-foreground' : contrastTextClass(color);

  return (
    <div
      data-event-id={ev.id}
      title={showText ? undefined : `${ev.title}, ${ev.start_time}`}
      className={`absolute rounded-[7px] pointer-events-auto select-none cursor-pointer overflow-hidden event-card-clickable text-xs hover:brightness-105 ${text} ${
        density === 'day' ? 'px-2 md:px-3' : 'px-2'
      } ${oneLine ? 'flex items-center leading-tight' : 'py-1 md:py-1.5 leading-snug'} ${
        highlighted ? 'ring-2 ring-white z-20' : selected ? 'outline-2 outline-offset-2 outline-primary z-20' : ''
      }`}
      style={{
        top: `${topPx + 1}px`,
        height: `${blockPx}px`,
        fontSize: oneLine ? `${Math.min(FONT_PX, blockPx * 0.9)}px` : undefined,
        left: `calc(${leftPercent}% + 1px)`,
        width: `calc(${widthPercent}% - 3px)`,
        backgroundColor: ev.isPending ? `${color}66` : color,
      }}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(ev, e);
      }}
    >
      {oneLine ? (
        showText && (
          <div className="truncate">
            <span className="font-semibold">{ev.title}</span>
            <span className={`opacity-85 ${density === 'day' ? 'md:hidden' : ''}`}>, {ev.start_time}</span>
            {density === 'day' && <span className="hidden md:inline ml-2.5 opacity-85">{ev.clock_range}</span>}
          </div>
        )
      ) : (
        <div className={inline ? 'md:flex md:items-baseline md:gap-2.5' : ''}>
          <div className="font-semibold truncate">
            {ev.title}
            {density === 'day' && ev.recurrenceId && (
              <span className="ml-1.5 opacity-85" title="Recurring event">
                ↻
              </span>
            )}
          </div>
          <div className={`opacity-85 truncate text-[11px] md:text-xs ${inline ? 'md:shrink-0' : ''}`}>{ev.clock_range}</div>
        </div>
      )}
    </div>
  );
}
