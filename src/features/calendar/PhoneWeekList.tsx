'use client';

import { useEffect, useRef } from 'react';
import { formatHours } from '@/features/stats/dayHours';
import CalendarDayTasks from '@/features/tasks/components/CalendarDayTasks';
import type { CalendarTasksByDay } from '@/lib/calendarTasks';
import { coveredMinutes } from '@/lib/coveredMinutes';
import type { PositionedEvent } from '@/lib/overlap';

const startOf = (ev: PositionedEvent) => ev.top_position ?? 0;

/** Hours logged, overlaps counted once. Events waiting for review don't count. */
function hoursOf(events: PositionedEvent[]): number {
  return (
    coveredMinutes(
      events.filter((e) => !e.isPending).map((e) => ({ startMin: startOf(e), endMin: startOf(e) + (e.height ?? 0) })),
    ) / 60
  );
}

/** The week as a list of events by day, on phones. Days with nothing on them are left out. */
export default function PhoneWeekList({
  days,
  tasksByDay,
  selected,
  onOpen,
}: {
  days: { day: string; events: PositionedEvent[] }[];
  tasksByDay: CalendarTasksByDay;
  /** Scrolled to, or the next day with events, whenever a new object is passed. */
  selected: { day: string };
  onOpen: (ev: PositionedEvent) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = ref.current;
    const target = [...(list?.querySelectorAll<HTMLElement>('[data-day]') ?? [])].find((el) => el.dataset.day! >= selected.day);
    if (list && target) list.scrollTop += target.getBoundingClientRect().top - list.getBoundingClientRect().top;
  }, [selected]);

  const shown = days
    .map((d) => ({ ...d, tasks: tasksByDay[d.day] ?? [] }))
    .filter((d) => d.events.length > 0 || d.tasks.length > 0);

  if (shown.length === 0) {
    return <p className="md:hidden flex-1 px-4 pt-12 text-center text-[13px] text-muted-foreground">No events this week</p>;
  }

  return (
    <div ref={ref} className="md:hidden flex-1 min-h-0 overflow-y-auto px-1.5 pb-24">
      {shown.map(({ day, events, tasks }) => {
        const hours = hoursOf(events);
        return (
          <section key={day} data-day={day}>
            <div className="flex items-baseline justify-between px-2.5 pt-4.5 pb-1">
              <h2 className="text-[13px] font-semibold">
                {new Date(`${day}T00:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
              </h2>
              {hours > 0 && <span className="text-xs text-muted-foreground">{formatHours(hours)}</span>}
            </div>
            {tasks.length > 0 && (
              <div className="px-2.5 py-1">
                <CalendarDayTasks date={day} tasks={tasks} />
              </div>
            )}
            {events.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onOpen(ev)}
                className="w-full min-h-11 flex items-center gap-2.5 px-2.5 rounded-lg text-left active:bg-secondary cursor-pointer"
              >
                <span
                  className="shrink-0 h-2.5 w-2.5 rounded-[3px]"
                  style={{ backgroundColor: ev.isPending ? `${ev.tag_color}66` : ev.tag_color }}
                />
                <span className="flex-1 min-w-0 truncate text-[13px]">{ev.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground whitespace-nowrap">{ev.clock_range}</span>
              </button>
            ))}
          </section>
        );
      })}
    </div>
  );
}
