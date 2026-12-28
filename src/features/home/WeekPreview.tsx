import { contrastTextClass, hourLabel } from '@/features/events/positionEvents';
import { SAMPLE_WEEK, TAG_COLORS, type SampleEvent } from './sampleData';

const START_HOUR = 7;
const END_HOUR = 22;
const HOUR_PX = 29;

const HOUR_LINES = Array.from({ length: END_HOUR - START_HOUR - 1 }, (_, i) => START_HOUR + 1 + i);

/** Phones only have room for Monday to Wednesday. */
const phoneClass = (dayIndex: number) => (dayIndex >= 1 && dayIndex <= 3 ? '' : 'max-md:hidden');

function PreviewEvent({ event }: { event: SampleEvent }) {
  const start = Math.max(event.start, START_HOUR);
  const height = (event.end - start) * HOUR_PX - 2;
  const tiny = height < 16;
  const color = TAG_COLORS[event.tag];
  return (
    <div
      className={`absolute left-0.5 right-[3px] rounded-[5px] px-[7px] truncate font-semibold ${contrastTextClass(color)}`}
      style={{
        top: (start - START_HOUR) * HOUR_PX,
        height,
        backgroundColor: color,
        paddingTop: tiny ? 0 : height < 24 ? 1 : 4,
        fontSize: tiny ? 10 : 12,
        lineHeight: `${tiny ? height : 16}px`,
      }}
    >
      {event.title}
    </div>
  );
}

export default function WeekPreview() {
  return (
    <div
      role="img"
      aria-label="A week in the calendar, filled with color-coded events"
      className="rounded-xl border border-border overflow-hidden"
    >
      <div className="flex h-12 pl-[52px] border-b border-border">
        {SAMPLE_WEEK.map((day, i) => (
          <div
            key={day.weekday}
            className={`flex-1 min-w-0 flex items-center gap-[7px] pl-2.5 border-l border-border text-[13px] text-muted-foreground ${phoneClass(i)}`}
          >
            {day.weekday}
            <span className="text-[15px] font-semibold text-foreground">{day.date}</span>
          </div>
        ))}
      </div>
      <div className="relative pl-[52px]" style={{ height: (END_HOUR - START_HOUR) * HOUR_PX - 1 }}>
        {HOUR_LINES.map((hour) => (
          <div
            key={hour}
            className="absolute left-[52px] right-0 border-t border-[var(--grid-line)]"
            style={{ top: (hour - START_HOUR) * HOUR_PX }}
          >
            <span className="absolute right-full -top-[7px] mr-2 text-[11px] leading-[14px] text-muted-foreground whitespace-nowrap">
              {hourLabel(hour)}
            </span>
          </div>
        ))}
        <div className="flex h-full">
          {SAMPLE_WEEK.map((day, i) => (
            <div key={day.weekday} className={`relative flex-1 min-w-0 border-l border-border ${phoneClass(i)}`}>
              {day.events
                .filter((e) => e.end > START_HOUR && e.start < END_HOUR)
                .map((e) => <PreviewEvent key={e.start} event={e} />)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
