'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import { selectStateOf } from '@/app/components/Select';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type { PositionedEvent } from '@/lib/overlap';
import { useSwipeNavigation } from '@/lib/useSwipeNavigation';
import { track } from '@/lib/track';
import { useDateNavigation } from '@/lib/useDateNavigation';
import EventSearch from '@/features/search/EventSearch';
import PhoneSearch from '@/features/search/PhoneSearch';
import PhoneCalendarHeader from '@/features/calendar/PhoneCalendarHeader';
import { savePhoneWeekLayout, type PhoneView } from '@/features/calendar/phoneView';
import LogButton from '@/features/today/LogButton';
import { useToday } from '@/app/components/phone/PhoneShell';
import { startOfWeek, type WeekStart } from '@/lib/week';
import CalendarViewSwitch from '@/app/components/CalendarViewSwitch';
import { shiftDateStr } from '@/lib/timezone';
import { isInsideModal } from '@/app/components/ConfirmDialog';
import { useEventEditor } from '@/features/events/useEventEditor';
import { useEditorPlacement } from '@/features/events/useEditorPlacement';
import EventEditor from '@/features/events/components/EventEditor';
import EventBlock from '@/features/events/components/EventBlock';
import DraftBlock from '@/features/events/components/DraftBlock';
import NewEventButton from '@/features/events/components/NewEventButton';
import NowLine from '@/features/events/components/NowLine';
import ZoomControls from '@/features/events/components/ZoomControls';
import { useStartNewEvent } from '@/features/events/useStartNewEvent';
import { useLogGapRequest } from '@/features/events/useLogGapRequest';
import { useDragCreate } from '@/features/events/useDragCreate';
import { fieldsToRange, rangeToFields } from '@/features/events/dragCreate';
import { hourLabel, positionEventsForDay } from '@/features/events/positionEvents';
import { useTimelineZoom } from '@/features/events/useTimelineZoom';
import type { SubtagDisplay } from '@/lib/tags';
import type { CalendarTask } from '@/lib/calendarTasks';
import CalendarDayTasks from '@/features/tasks/components/CalendarDayTasks';

interface Tag {
  id: number;
  name: string;
  color: string;
  isArchived: number;
  scope: string;
  parentId: number | null;
}

interface DailyCalendarClientProps {
  date: string;
  /** 0 = Sunday. */
  weekStart: WeekStart;
  initialEvents: any[];
  tags: Tag[];
  tasks: CalendarTask[];
  subtagDisplay: SubtagDisplay;
}

// 7am at the default zoom.
const PHONE_FIRST_SCROLL = 7 * 60 - 10;

export default function DailyCalendarClient({ date, weekStart, initialEvents, tags, tasks, subtagDisplay }: DailyCalendarClientProps) {
  // --- Scroll Restoration ---
  const timelineContainerRef = useRef<HTMLDivElement>(null);
  const { zoomLevel, changeZoom, resetZoom } = useTimelineZoom(timelineContainerRef);
  const editorPopoverRef = useRef<HTMLDivElement>(null);

  const saveScroll = () => {
    if (timelineContainerRef.current) {
      localStorage.setItem('calendarScrollPos', String(timelineContainerRef.current.scrollTop));
    }
  };

  // --- Date navigation ---
  // Paging is debounced: `activeDate` is the day the user has paged to, which
  // is `date` except during the moment a coalesced fetch is still catching up.
  // Everything about *navigation* reads `activeDate` so a held arrow key keeps
  // stepping forward; everything about the *events* keeps reading `date`,
  // since those are what the server actually rendered.
  const { active: activeDate, navigateTo } = useDateNavigation(date, (d) => `/calendar/${d}`);
  const prevDayStr = shiftDateStr(activeDate, -1);
  const nextDayStr = shiftDateStr(activeDate, 1);
  const today = useToday();
  const router = useRouter();
  const goTo = (day: string) => {
    saveScroll();
    navigateTo(day);
  };
  const changePhoneView = (view: PhoneView) => {
    if (view === 'day') return;
    saveScroll();
    savePhoneWeekLayout(view);
    router.push(`/weekly/${activeDate}`);
  };
  const displayDate = new Date(activeDate + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
  // Restore the timeline's scroll position
  useEffect(() => {
    // Skip scroll restore on a search deep link — the deep-link handler owns the
    // scroll position in that case, and restoring would fight it.
    const isDeepLink =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has('event');
    // Phones start in the morning; a whole screen of empty night isn't useful.
    const firstScroll = window.matchMedia('(max-width: 767px)').matches ? PHONE_FIRST_SCROLL : 0;
    const savedScroll = localStorage.getItem('calendarScrollPos');
    if (!isDeepLink && timelineContainerRef.current) {
      timelineContainerRef.current.scrollTop = savedScroll ? parseInt(savedScroll, 10) : firstScroll;
    }
  }, []);

  // Arrow keys page between days (zoom keys live in useTimelineZoom)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isInsideModal(e.target)) return;
      // An open dropdown owns the keyboard; a closed one is a form field.
      const select = selectStateOf(e.target);
      if (select === 'open') return;
      const isInput =
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        select !== null;

      if (!e.metaKey && !e.ctrlKey && !isInput) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          track('nav.keyboard');
          saveScroll();
          navigateTo(prevDayStr);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          track('nav.keyboard');
          saveScroll();
          navigateTo(nextDayStr);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [navigateTo, prevDayStr, nextDayStr]);

  // Positions are in minutes, not pixels, so zooming doesn't recompute them.
  const positionedEvents = useMemo(
    () => positionEventsForDay(initialEvents, new Date(date + 'T00:00:00'), tags, subtagDisplay),
    [date, initialEvents, tags, subtagDisplay]
  );

  const editor = useEventEditor({ beforeMutate: saveScroll });
  const placement = useEditorPlacement({
    open: editor.isOpen,
    popoverRef: editorPopoverRef,
    containerRef: timelineContainerRef,
    zoomLevel,
  });

  // Destructured: `attachTouch` goes in a ref prop, which would otherwise mark the whole object a ref.
  const { bind: bindDragCreate, preview: dragPreview, attachTouch } = useDragCreate({
    zoomLevel,
    suspended: editor.isOpen,
    touchHold: true,
    scroller: () => timelineContainerRef.current,
    onCreate: (day, range, e) => {
      saveScroll();
      placement.anchorBeside(range.startMin, e.currentTarget.getBoundingClientRect(), e.clientX);
      editor.openNew(rangeToFields(day, range));
    },
  });
  const draftRange =
    dragPreview ?? (editor.isNew ? fieldsToRange(date, editor.fields) : null);
  const startNewEvent = useStartNewEvent({
    containerRef: timelineContainerRef,
    zoomLevel,
    anchorBeside: placement.anchorBeside,
    openNew: editor.openNew,
    beforeOpen: saveScroll,
  });
  useLogGapRequest(startNewEvent);

  const handleOpenEditOverlay = (ev: PositionedEvent, e: React.MouseEvent) => {
    saveScroll();
    placement.anchorAt(e);
    editor.open(ev);
  };

  // Deep link from search: when arriving with ?event=<id>, the matching event is
  // ring-highlighted purely from the URL during render (see the card's class),
  // so it needs no state/timer and clears on navigation. This effect only scrolls
  // that event into view once. A ref guards against re-scrolling.
  const searchParams = useSearchParams();
  const highlightEventId = searchParams.get('event')
    ? parseInt(searchParams.get('event') as string, 10)
    : null;
  const scrolledToEventParam = useRef<string | null>(null);
  useEffect(() => {
    const idParam = searchParams.get('event');
    if (!idParam || scrolledToEventParam.current === idParam) return;

    const ev = positionedEvents.find((e) => e.id === parseInt(idParam, 10));
    if (!ev) return;

    // The event card renders a little after mount (dev renders can lag), so poll
    // for it before scrolling rather than guessing a fixed delay. Uses setTimeout
    // (not requestAnimationFrame, which is paused while the tab is backgrounded).
    let tries = 0;
    const scrollToEvent = () => {
      if (scrolledToEventParam.current === idParam) return; // already done
      const container = timelineContainerRef.current;
      const card = container?.querySelector<HTMLElement>(`[data-event-id="${ev.id}"]`);
      if (container && card) {
        scrolledToEventParam.current = idParam;
        // Scroll the event's start ~120px below the top of the timeline.
        const rect = container.getBoundingClientRect();
        container.scrollTop += card.getBoundingClientRect().top - (rect.top + 120);
        return;
      }
      if (tries++ < 40) setTimeout(scrollToEvent, 60);
    };
    setTimeout(scrollToEvent, 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Mobile paging: swipe the timeline sideways to change days, mirroring the
  // arrow-key shortcuts above. Closes an open editor, as a tap outside it does;
  // swipes inside the editor don't count (it's a data-swipe-area).
  const swipeRef = useSwipeNavigation<HTMLDivElement>({
    onSwipeLeft: () => {
      editor.close();
      goTo(nextDayStr);
    },
    onSwipeRight: () => {
      editor.close();
      goTo(prevDayStr);
    },
    // Off mid-sweep, so dragging a held touch sideways can't change the day.
    enabled: !dragPreview,
  });

  return (
    <div ref={swipeRef} className="flex-1 flex flex-col md:flex-row overflow-hidden relative">
      {/* Main Timeline View */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        {date === today && <LogButton events={initialEvents} tags={tags} subtagDisplay={subtagDisplay} onLog={startNewEvent} />}
        <NewEventButton onClick={() => startNewEvent(date)} />

        <PhoneCalendarHeader
          view="day"
          week={startOfWeek(new Date(activeDate + 'T00:00:00'), weekStart).toLocaleDateString('en-CA')}
          selected={activeDate}
          search={<PhoneSearch tags={tags} subtagDisplay={subtagDisplay} />}
          onView={changePhoneView}
          onPick={goTo}
          onPickInStrip={goTo}
          onTurn={(weeks) => goTo(shiftDateStr(activeDate, weeks * 7))}
        />

        {/* Desktop header */}
        <div className="hidden md:flex h-16 border-b border-border items-center justify-between px-6 gap-2 shrink-0 glass-panel">
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => goTo(new Date().toLocaleDateString('en-CA'))}
              className="px-3 py-2 text-sm font-medium rounded-lg bg-card border border-border hover:bg-secondary text-foreground transition cursor-pointer"
            >
              Today
            </button>
            <button
              onClick={() => goTo(prevDayStr)}
              aria-label="Previous day"
              className="p-2 rounded-lg hover:bg-secondary text-foreground transition cursor-pointer"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              onClick={() => goTo(nextDayStr)}
              aria-label="Next day"
              className="p-2 rounded-lg hover:bg-secondary text-foreground transition cursor-pointer"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          <h1 className="flex-1 text-xl font-semibold tracking-tight truncate min-w-0 ml-2">{displayDate}</h1>

          <div className="flex items-center gap-3 shrink-0">
            <ZoomControls zoomLevel={zoomLevel} changeZoom={changeZoom} resetZoom={resetZoom} />
            <CalendarViewSwitch active="day" date={activeDate} />
            <EventSearch tags={tags} subtagDisplay={subtagDisplay} />
          </div>
        </div>

        {/* Tasks due this day, lined up with the events below: the reserved
            scrollbar gutter and 3px match the timeline and EventBlock. */}
        {tasks.length > 0 && (
          <div className="hidden md:flex shrink-0 border-b border-border overflow-hidden [scrollbar-gutter:stable]">
            <div className="w-16 shrink-0 border-r border-border flex items-start justify-end pr-3 pt-1.5 text-[11px] text-muted-foreground select-none">
              Tasks
            </div>
            <div className="flex-1 min-w-0 py-1 pr-[3px]">
              <CalendarDayTasks date={date} tasks={tasks} />
            </div>
          </div>
        )}

        {tasks.length > 0 && (
          <div className="md:hidden shrink-0 border-b border-border">
            <CalendarDayTasks date={date} tasks={tasks} plain />
          </div>
        )}

        {/* Scrollable Timeline Grid */}
        <div
          ref={timelineContainerRef}
          className="flex-1 overflow-y-auto relative timeline-container"
          id="timeline-container"
        >
          {/* Timeline Wrapper (24 hours * zoomLevel) */}
          <div className="relative w-full" style={{ height: `${zoomLevel * 24}px` }}>
            
            {/* Hour Labels */}
            <div className="absolute left-0 top-0 w-13 md:w-16 h-full border-r border-border bg-card/30 flex flex-col z-10 select-none">
              {Array.from({ length: 24 }).map((_, hour) => {
                return (
                  <div
                    key={hour}
                    className="absolute right-2 md:right-3 whitespace-nowrap text-[11px] text-muted-foreground"
                    style={{ top: `${hour * zoomLevel}px`, transform: 'translateY(-50%)' }}
                  >
                    {hourLabel(hour)}
                  </div>
                );
              })}
            </div>

            {/* Grid lines; click or drag here to create an event */}
            <div
              ref={attachTouch}
              data-day-column={date}
              className="absolute left-13 md:left-16 right-0 top-0 h-full select-none [-webkit-touch-callout:none]"
              {...bindDragCreate(date)}
            >
              {Array.from({ length: 24 }).map((_, hour) => (
                <React.Fragment key={hour}>
                  {/* Hour line */}
                  <div
                    className="absolute left-0 right-0 border-t border-border/40"
                    style={{ top: `${hour * zoomLevel}px` }}
                  />
                  <div
                    className="absolute left-0 right-0 hover:bg-secondary/10 cursor-pointer"
                    style={{ top: `${hour * zoomLevel}px`, height: `${zoomLevel / 2}px` }}
                  />
                  
                  {/* Half-hour line */}
                  <div
                    className="absolute left-0 right-0 border-t border-border/10 border-dashed"
                    style={{ top: `${hour * zoomLevel + zoomLevel / 2}px` }}
                  />
                  <div
                    className="absolute left-0 right-0 hover:bg-secondary/10 cursor-pointer"
                    style={{ top: `${hour * zoomLevel + zoomLevel / 2}px`, height: `${zoomLevel / 2}px` }}
                  />
                </React.Fragment>
              ))}
            </div>

            {/* Positioned Events Container */}
            <div className="absolute left-13 right-2 md:left-16 md:right-0 top-0 h-full pointer-events-none">
              {positionedEvents.map((ev) => (
                <EventBlock
                  key={ev.id}
                  ev={ev}
                  zoomLevel={zoomLevel}
                  density="day"
                  highlighted={highlightEventId === ev.id}
                  selected={editor.event?.id === ev.id}
                  onOpen={handleOpenEditOverlay}
                />
              ))}
              {date === today && <NowLine zoomLevel={zoomLevel} />}
              {draftRange && (
                <DraftBlock
                  range={draftRange}
                  title={dragPreview ? undefined : editor.fields.title}
                  color={dragPreview ? undefined : tags.find((t) => t.name === editor.fields.tag)?.color}
                  zoomLevel={zoomLevel}
                />
              )}
            </div>

          </div>
        </div>
      </div>

      <EventEditor editor={editor} tags={tags} popoverRef={editorPopoverRef} />
    </div>
  );
}
