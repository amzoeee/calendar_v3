import type { LifetimeEvents } from '@/lib/lifetime';
import { eventTime } from './eventTime';

const WIDTH = 224;
const GAP = 14;

/** Name, day and time of the event under the mouse. */
export default function EventTip({ data, event, x, y, color }: { data: LifetimeEvents; event: number; x: number; y: number; color: string }) {
  const { day, time } = eventTime(data, event);
  return (
    <div
      role="tooltip"
      className="fixed z-[100] pointer-events-none px-3 py-2 rounded-lg bg-popover border border-border shadow-2xl text-[13px] text-muted-foreground"
      style={{
        width: WIDTH,
        left: x + GAP + WIDTH > window.innerWidth ? x - GAP - WIDTH : x + GAP,
        top: Math.min(y + GAP, window.innerHeight - 100),
      }}
    >
      <p className="flex items-baseline gap-2 text-sm font-semibold text-foreground">
        <span className="shrink-0 h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: color }} />
        <span className="wrap-anywhere">{data.titles[data.titleIdx[event]]}</span>
      </p>
      <p className="mt-1">{day}</p>
      <p>{time}</p>
    </div>
  );
}
