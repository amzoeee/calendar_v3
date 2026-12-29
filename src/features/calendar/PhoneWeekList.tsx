'use client';

import { useEffect, useRef } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { formatHours } from '@/features/stats/dayHours';
import CalendarDayTasks from '@/features/tasks/components/CalendarDayTasks';
import type { CalendarTasksByDay } from '@/lib/calendarTasks';
import { coveredMinutes } from '@/lib/coveredMinutes';
import type { PositionedEvent } from '@/lib/overlap';
import { shiftDateStr } from '@/lib/timezone';
import { track } from '@/lib/track';
import { weekTitle } from '@/lib/week';
import { usePullPastEnd, type Pull } from './usePullPastEnd';

// First day of the week to open at its end, after pulling back into it. Outlives
// the remount that changing weeks causes.
let openAtEnd: string | null = null;

const startOf = (ev: PositionedEvent) => ev.top_position ?? 0;

/** Hours logged, overlaps counted once. Events waiting for review don't count. */
function hoursOf(events: PositionedEvent[]): number {
  return (
    coveredMinutes(
      events.filter((e) => !e.isPending).map((e) => ({ startMin: startOf(e), endMin: startOf(e) + (e.height ?? 0) })),
    ) / 60
  );
}

const at = (day: string) => new Date(`${day}T00:00:00`);

/** The week a pull leads to, in the space the list leaves behind. */
function PullHint({ pull, first }: { pull: Pull; first: string }) {
  const Icon = pull.direction === 'down' ? ArrowDown : ArrowUp;
  return (
    <p
      className={`absolute inset-x-0 h-12 flex items-center justify-center gap-1.5 text-[13px] font-medium transition-colors ${
        pull.direction === 'down' ? 'bottom-0' : 'top-0'
      } ${pull.ready ? 'text-primary' : 'text-muted-foreground'}`}
    >
      <Icon className="h-4 w-4" />
      {weekTitle(at(first), at(shiftDateStr(first, 6)), true)}
    </p>
  );
}

/** The week as a list of events by day, on phones. Days with nothing on them are left out. */
export default function PhoneWeekList({
  days,
  tasksByDay,
  selected,
  onOpen,
  onTurn,
}: {
  days: { day: string; events: PositionedEvent[] }[];
  tasksByDay: CalendarTasksByDay;
  /** Scrolled to, or the next day with events, whenever a new object is passed. */
  selected: { day: string };
  onOpen: (ev: PositionedEvent) => void;
  /** Pulled past the bottom (1) or the top (-1). */
  onTurn: (weeks: 1 | -1) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const first = days[0].day;

  const pull = usePullPastEnd(ref, (direction) => {
    track('nav.swipe');
    openAtEnd = direction === 'up' ? shiftDateStr(first, -7) : null;
    onTurn(direction === 'down' ? 1 : -1);
  });

  useEffect(() => {
    const list = ref.current;
    const atEnd = openAtEnd === first;
    // Not right away: in development React runs this twice.
    setTimeout(() => {
      openAtEnd = null;
    });
    if (list && atEnd) {
      list.scrollTop = list.scrollHeight;
      return;
    }
    const target = [...(list?.querySelectorAll<HTMLElement>('[data-day]') ?? [])].find((el) => el.dataset.day! >= selected.day);
    if (list && target) list.scrollTop += target.getBoundingClientRect().top - list.getBoundingClientRect().top;
  }, [selected, first]);

  const shown = days
    .map((d) => ({ ...d, tasks: tasksByDay[d.day] ?? [] }))
    .filter((d) => d.events.length > 0 || d.tasks.length > 0);

  return (
    <div className="md:hidden relative flex-1 min-h-0 overflow-hidden">
      {pull && <PullHint pull={pull} first={shiftDateStr(first, pull.direction === 'down' ? 7 : -7)} />}
      <div
        ref={ref}
        data-phone-week-list
        className="relative h-full overflow-y-auto overscroll-y-contain bg-background px-1.5"
      >
        {shown.length === 0 && <p className="px-4 pt-12 text-center text-[13px] text-muted-foreground">No events this week</p>}
        {shown.map(({ day, events, tasks }) => {
          const hours = hoursOf(events);
          return (
            <section key={day} data-day={day}>
              <div className="flex items-baseline justify-between px-2.5 pt-4.5 pb-1">
                <h2 className="text-[13px] font-semibold">
                  {at(day).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
                </h2>
                {hours > 0 && <span className="text-xs text-muted-foreground">{formatHours(hours)}</span>}
              </div>
              {tasks.length > 0 && (
                <div className="px-2.5 py-1">
                  <CalendarDayTasks date={day} tasks={tasks} layout="plain" />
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
    </div>
  );
}
