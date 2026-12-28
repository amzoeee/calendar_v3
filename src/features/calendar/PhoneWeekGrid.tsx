'use client';

import { useRef } from 'react';
import NowLine from '@/features/events/components/NowLine';
import { contrastTextClass, hourLabel, UNTAGGED_COLOR } from '@/features/events/positionEvents';
import type { PositionedEvent } from '@/lib/overlap';
import { usePhoneGridZoom } from './usePhoneGridZoom';

const HOURS = Array.from({ length: 24 }, (_, h) => h);
// Shorter than this is too small to tap.
const MIN_BLOCK_PX = 8;
// Room for a line of text, and for that line to sit at the top.
const TEXT_PX = 11;
const TALL_PX = 26;
// Names stay on one line and fade out at the edge.
const FADE = 'linear-gradient(to right, #000 calc(100% - 9px), transparent)';

function Block({ ev, zoom, onOpen }: { ev: PositionedEvent; zoom: number; onOpen: (ev: PositionedEvent) => void }) {
  const width = 100 / (ev.overlap_total || 1);
  const height = Math.max(MIN_BLOCK_PX, ((ev.height ?? 0) / 60) * zoom - 2);
  const color = ev.tag_color || UNTAGGED_COLOR;
  return (
    <button
      type="button"
      data-event-id={ev.id}
      onClick={() => onOpen(ev)}
      aria-label={`${ev.title}, ${ev.time_range}`}
      className={`absolute flex overflow-hidden rounded pl-1 text-left text-[10px] leading-[13px] font-medium cursor-pointer event-card-clickable ${
        height < TALL_PX ? 'items-center' : 'items-start pt-1.25'
      } ${ev.isPending ? 'text-foreground' : contrastTextClass(color)}`}
      style={{
        top: ((ev.top_position ?? 0) / 60) * zoom + 1,
        height,
        left: `calc(${(ev.overlap_column || 0) * width}% + 1px)`,
        width: `calc(${width}% - 2px)`,
        backgroundColor: ev.isPending ? `${color}66` : color,
      }}
    >
      {height >= TEXT_PX && (
        <span className="flex-1 min-w-0 overflow-hidden whitespace-nowrap" style={{ maskImage: FADE, WebkitMaskImage: FADE }}>
          {ev.title}
        </span>
      )}
    </button>
  );
}

/** Seven narrow columns under the week strip, on phones. */
export default function PhoneWeekGrid({
  days,
  today,
  onOpen,
}: {
  days: { day: string; events: PositionedEvent[] }[];
  today: string;
  onOpen: (ev: PositionedEvent) => void;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const { zoom, gridProps } = usePhoneGridZoom(gridRef);

  return (
    <div ref={gridRef} {...gridProps} data-phone-week-grid className="md:hidden flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
      <div className="relative flex" style={{ height: zoom * 24 }}>
        <div className="relative w-9 shrink-0 border-r border-border select-none">
          {HOURS.slice(1).map((h) => (
            <span
              key={h}
              className="absolute right-1.5 -translate-y-1/2 text-[10px] text-muted-foreground whitespace-nowrap"
              style={{ top: h * zoom }}
            >
              {hourLabel(h).replace(' ', '')}
            </span>
          ))}
        </div>
        <div className="relative flex-1 grid grid-cols-7">
          <div className="absolute inset-0 pointer-events-none">
            {HOURS.slice(1).map((h) => (
              <div key={h} className="absolute inset-x-0 border-t border-border/60" style={{ top: h * zoom }} />
            ))}
          </div>
          {days.map(({ day, events }) => (
            <div key={day} className={`relative border-r border-border/40 ${day === today ? 'bg-primary/5' : ''}`}>
              {events.map((ev) => (
                <Block key={ev.id} ev={ev} zoom={zoom} onOpen={onOpen} />
              ))}
              {day === today && <NowLine zoomLevel={zoom} dot={false} />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
