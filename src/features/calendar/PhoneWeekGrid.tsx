'use client';

import { useEffect, useRef } from 'react';
import NowLine from '@/features/events/components/NowLine';
import type { MinuteRange } from '@/features/events/dragCreate';
import { contrastTextClass, hourLabel, UNTAGGED_COLOR } from '@/features/events/positionEvents';
import { useDragCreate } from '@/features/events/useDragCreate';
import { clockLabel } from '@/lib/clockLabel';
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

/** An event being swept out or drafted. Too narrow for a name, so it shows its times. */
function Draft({ range, zoom }: { range: MinuteRange; zoom: number }) {
  const height = ((range.endMin - range.startMin) / 60) * zoom - 2;
  return (
    <div
      data-draft-block
      className={`absolute inset-x-px z-20 flex flex-col overflow-hidden rounded bg-primary pl-1 text-[10px] leading-[13px] font-medium text-primary-foreground pointer-events-none whitespace-nowrap ${
        height < TALL_PX ? 'justify-center' : 'justify-between py-0.5'
      }`}
      style={{ top: (range.startMin / 60) * zoom + 1, height }}
    >
      {height >= TEXT_PX && <span>{clockLabel(range.startMin)}</span>}
      {height >= TALL_PX && <span>{clockLabel(range.endMin)}</span>}
    </div>
  );
}

/** Seven narrow columns under the week strip, on phones. Hold and drag to add an event. */
export default function PhoneWeekGrid({
  days,
  today,
  onOpen,
  editing,
  draftFor,
  onCreate,
  onSweepChange,
}: {
  days: { day: string; events: PositionedEvent[] }[];
  today: string;
  onOpen: (ev: PositionedEvent) => void;
  /** The editor is open, so a press shouldn't start an event. */
  editing: boolean;
  /** The unsaved event in the editor, if it's on `day`. */
  draftFor: (day: string) => MinuteRange | null;
  onCreate: (day: string, range: MinuteRange) => void;
  /** A sweep began or ended. */
  onSweepChange: (sweeping: boolean) => void;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const { zoom, gridProps } = usePhoneGridZoom(gridRef);
  const { bind, preview, attachTouch } = useDragCreate({
    zoomLevel: zoom,
    suspended: editing,
    touchHold: true,
    scroller: () => gridRef.current,
    onCreate,
  });
  const sweeping = preview !== null;
  useEffect(() => onSweepChange(sweeping), [sweeping, onSweepChange]);

  return (
    <div ref={gridRef} {...gridProps} data-phone-week-grid className="md:hidden flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-none">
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
        <div ref={attachTouch} className="relative flex-1 grid grid-cols-7 select-none [-webkit-touch-callout:none]">
          <div className="absolute inset-0 pointer-events-none">
            {HOURS.slice(1).map((h) => (
              <div key={h} className="absolute inset-x-0 border-t border-border/60" style={{ top: h * zoom }} />
            ))}
          </div>
          {days.map(({ day, events }) => {
            const draft = preview ? (preview.date === day ? preview : null) : draftFor(day);
            return (
              <div
                key={day}
                {...bind(day)}
                className={`relative border-r border-border/40 ${day === today ? 'bg-primary/5' : ''}`}
              >
                {events.map((ev) => (
                  <Block key={ev.id} ev={ev} zoom={zoom} onOpen={onOpen} />
                ))}
                {day === today && <NowLine zoomLevel={zoom} dot={false} />}
                {draft && <Draft range={draft} zoom={zoom} />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
