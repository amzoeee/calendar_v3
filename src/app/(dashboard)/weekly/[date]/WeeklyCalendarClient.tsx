'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { selectStateOf } from '@/app/components/Select';
import { startOfWeek, weekTitle, type WeekStart } from '@/lib/week';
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
import PhoneWeekGrid from '@/features/calendar/PhoneWeekGrid';
import PhoneWeekList from '@/features/calendar/PhoneWeekList';
import { usePhoneWeekLayout, type PhoneView, type PhoneWeekLayout } from '@/features/calendar/phoneView';
import LogButton from '@/features/today/LogButton';
import { useToday } from '@/app/components/phone/PhoneShell';
import CalendarViewSwitch from '@/app/components/CalendarViewSwitch';
import { shiftDateStr } from '@/lib/timezone';
import { isInsideModal } from '@/app/components/ConfirmDialog';
import { useEventEditor } from '@/features/events/useEventEditor';
import { useEditorPlacement } from '@/features/events/useEditorPlacement';
import EventEditor from '@/features/events/components/EventEditor';
import EventBlock from '@/features/events/components/EventBlock';
import DraftBlock from '@/features/events/components/DraftBlock';
import { useDragCreate } from '@/features/events/useDragCreate';
import NewEventButton from '@/features/events/components/NewEventButton';
import NowLine from '@/features/events/components/NowLine';
import ZoomControls from '@/features/events/components/ZoomControls';
import { useStartNewEvent } from '@/features/events/useStartNewEvent';
import { useLogGapRequest } from '@/features/events/useLogGapRequest';
import { fieldsToRange, rangeToFields } from '@/features/events/dragCreate';
import { hourLabel, positionEventsForDay } from '@/features/events/positionEvents';
import { useTimelineZoom } from '@/features/events/useTimelineZoom';
import type { SubtagDisplay } from '@/lib/tags';
import type { CalendarTasksByDay } from '@/lib/calendarTasks';
import CalendarDayTasks from '@/features/tasks/components/CalendarDayTasks';

interface Tag {
  id: number;
  name: string;
  color: string;
  isArchived: number;
  scope: string;
  parentId: number | null;
}

interface WeeklyCalendarClientProps {
  date: string;
  weekStartDate: string;
  /** 0 = Sunday. Only for going to another date; the grid follows weekStartDate. */
  weekStart: WeekStart;
  initialEvents: any[];
  tags: Tag[];
  /** Keyed by the viewer's "YYYY-MM-DD". */
  tasksByDay: CalendarTasksByDay;
  subtagDisplay: SubtagDisplay;
  initialPhoneLayout: PhoneWeekLayout;
}

export default function WeeklyCalendarClient({ date, weekStartDate, weekStart, initialEvents, tags, tasksByDay, subtagDisplay, initialPhoneLayout }: WeeklyCalendarClientProps) {

  // --- Zoom & Scroll ---
  const timelineContainerRef = useRef<HTMLDivElement>(null);
  const { zoomLevel, changeZoom, resetZoom } = useTimelineZoom(timelineContainerRef);

  const editorPopoverRef = useRef<HTMLDivElement>(null);

  const saveScroll = () => {
    const timeline = timelineContainerRef.current;
    // Hidden on phones, where it would save 0 over the day view's position.
    if (timeline?.clientHeight) localStorage.setItem('calendarScrollPos', String(timeline.scrollTop));
  };


  // Get week dates (7 dates from the given first day of the week)
  const getWeekDates = (first: string): Date[] => {
    const dates: Date[] = [];
    const start = new Date(first + 'T00:00:00');
    for (let i = 0; i < 7; i++) {
      // Calendar days, not 24h steps — DST days are 23 or 25 hours.
      dates.push(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    }
    return dates;
  };

  // Depends only on weekStartDate, so it stays referentially stable across the
  // frequent re-renders that don't change the week (zoom, overlay state).
  const weekDates = useMemo(() => getWeekDates(weekStartDate), [weekStartDate]);

  // Navigation. Paging is debounced, so `activeWeekStart` is the week the user
  // has paged to, which is `weekStartDate` except while a coalesced fetch is
  // catching up. Navigation and the header title read it so a held arrow key
  // keeps stepping; the grid below keeps rendering `weekDates` — the week the
  // server actually sent — until the new one arrives.
  const { active: activeWeekStart, navigateTo } = useDateNavigation(weekStartDate, (d) => `/weekly/${d}`);
  const prevWeekStr = shiftDateStr(activeWeekStart, -7);
  const nextWeekStr = shiftDateStr(activeWeekStart, 7);
  const titleWeekDates = useMemo(() => getWeekDates(activeWeekStart), [activeWeekStart]);
  // Load state
  useEffect(() => {
    const savedScroll = localStorage.getItem('calendarScrollPos');
    if (savedScroll && timelineContainerRef.current) {
      timelineContainerRef.current.scrollTop = parseInt(savedScroll, 10);
    }
  }, []);

  // Arrow keys page between weeks (zoom keys live in useTimelineZoom)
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
          navigateTo(prevWeekStr);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          track('nav.keyboard');
          saveScroll();
          navigateTo(nextWeekStr);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [navigateTo, prevWeekStr, nextWeekStr]);

  // Positions here are in *minutes*, not pixels — zoom is applied at render
  // time — so this survives zooming unchanged. Memoizing it keeps a zoom
  // keystroke from re-deriving every event's dates 14 times over (7 days x
  // both the mobile agenda and the desktop grid), which is what made spamming
  // the zoom keys lag.
  const positionedEventsByDay = useMemo(
    () =>
      weekDates.map((day) =>
        positionEventsForDay(initialEvents, day, tags, subtagDisplay).sort((a, b) => (a.top_position || 0) - (b.top_position || 0))
      ),
    [weekDates, initialEvents, tags, subtagDisplay]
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
  const draftRangeFor = (dayStr: string) =>
    dragPreview
      ? dragPreview.date === dayStr
        ? dragPreview
        : null
      : editor.isNew
        ? fieldsToRange(dayStr, editor.fields)
        : null;

  const startNewEvent = useStartNewEvent({
    containerRef: timelineContainerRef,
    zoomLevel,
    anchorBeside: placement.anchorBeside,
    openNew: editor.openNew,
    beforeOpen: saveScroll,
  });
  useLogGapRequest(startNewEvent);
  const today = useToday();
  const dayStrs = useMemo(() => weekDates.map((d) => d.toLocaleDateString('en-CA')), [weekDates]);
  const hasToday = dayStrs.includes(today);
  // Today if it's in this week, otherwise the week's first day.
  const newEventDay = hasToday ? today : dayStrs[0];

  // The route finds the week's first day itself, but the title needs it up
  // front to show the right week while the fetch is queued.
  const goToWeekOf = (day: string) => {
    saveScroll();
    navigateTo(startOfWeek(new Date(day + 'T00:00:00'), weekStart).toLocaleDateString('en-CA'), `/weekly/${day}`);
  };

  // --- Phones ---
  const router = useRouter();
  const [phoneLayout, setPhoneLayout] = usePhoneWeekLayout(initialPhoneLayout);
  const [phoneSweeping, setPhoneSweeping] = useState(false);
  // The day the list is scrolled to. A new object scrolls there again.
  const [listDay, setListDay] = useState({ day: date });
  const phoneDays = dayStrs.map((day, i) => ({ day, events: positionedEventsByDay[i] }));
  const settled = activeWeekStart === weekStartDate;
  const openDay = (day: string) => {
    saveScroll();
    router.push(`/calendar/${day}`);
  };
  const changePhoneView = (view: PhoneView) => {
    if (view === 'day') openDay(phoneLayout === 'list' && settled ? listDay.day : settled ? newEventDay : activeWeekStart);
    else setPhoneLayout(view);
  };

  const handleOpenEditOverlay = (ev: PositionedEvent, e: React.MouseEvent) => {
    saveScroll();
    placement.anchorAt(e);
    editor.open(ev);
  };

  // Mobile has no click point to anchor a popover to; it gets the bottom sheet.
  const handleOpenEditMobile = (ev: PositionedEvent) => {
    saveScroll();
    editor.open(ev);
  };

  // Mobile paging: swipe the agenda sideways to change weeks, mirroring the
  // arrow-key shortcuts above. Closes an open editor, as a tap outside it does;
  // swipes inside the editor don't count (it's a data-swipe-area).
  const swipeRef = useSwipeNavigation<HTMLDivElement>({
    onSwipeLeft: () => {
      editor.close();
      goToWeekOf(nextWeekStr);
    },
    onSwipeRight: () => {
      editor.close();
      goToWeekOf(prevWeekStr);
    },
    // Off mid-sweep, so dragging a held touch sideways can't change the week.
    enabled: !dragPreview && !phoneSweeping,
  });

  return (
    <div ref={swipeRef} className="flex-1 flex flex-col overflow-hidden relative">

      {phoneLayout === 'week' && hasToday && (
        <LogButton events={initialEvents} tags={tags} subtagDisplay={subtagDisplay} onLog={startNewEvent} />
      )}
      <NewEventButton onClick={() => startNewEvent(newEventDay)} />

      <PhoneCalendarHeader
        view={phoneLayout}
        week={activeWeekStart}
        selected={settled ? listDay.day : null}
        search={<PhoneSearch tags={tags} subtagDisplay={subtagDisplay} />}
        onView={changePhoneView}
        onPick={(day) => (settled && dayStrs.includes(day) ? setListDay({ day }) : goToWeekOf(day))}
        onPickInStrip={(day) => {
          if (phoneLayout === 'week') openDay(day);
          else if (settled) setListDay({ day });
          else goToWeekOf(day);
        }}
        onTurn={(weeks) => goToWeekOf(shiftDateStr(activeWeekStart, weeks * 7))}
      />

      {/* Desktop header */}
      <div className="hidden md:flex h-16 border-b border-border items-center justify-between px-6 gap-2 shrink-0 glass-panel">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => goToWeekOf(new Date().toLocaleDateString('en-CA'))}
            className="px-3 py-2 text-sm font-medium rounded-lg bg-card border border-border hover:bg-secondary text-foreground transition cursor-pointer"
          >
            Today
          </button>
          <button
            onClick={() => goToWeekOf(prevWeekStr)}
            aria-label="Previous week"
            className="p-2 rounded-lg hover:bg-secondary text-foreground transition cursor-pointer"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            onClick={() => goToWeekOf(nextWeekStr)}
            aria-label="Next week"
            className="p-2 rounded-lg hover:bg-secondary text-foreground transition cursor-pointer"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>

        <h1 className="flex-1 text-xl font-semibold tracking-tight truncate min-w-0 ml-2">
          {weekTitle(titleWeekDates[0], titleWeekDates[6])}
        </h1>

        <div className="flex items-center gap-4 shrink-0">
          <ZoomControls zoomLevel={zoomLevel} changeZoom={changeZoom} resetZoom={resetZoom} />
          {/* Day view opens on the date you came in with, until you page to another week. */}
          <CalendarViewSwitch active="week" date={activeWeekStart === weekStartDate ? date : activeWeekStart} />
          <EventSearch tags={tags} subtagDisplay={subtagDisplay} />
        </div>
      </div>

      {phoneLayout === 'list' ? (
        <PhoneWeekList
          days={phoneDays}
          tasksByDay={tasksByDay}
          selected={listDay}
          onOpen={handleOpenEditMobile}
          // Going back, the week's last day is the one in view.
          onTurn={(weeks) => goToWeekOf(shiftDateStr(weekStartDate, weeks === 1 ? 7 : -1))}
        />
      ) : (
        <PhoneWeekGrid
          days={phoneDays}
          today={today}
          onOpen={handleOpenEditMobile}
          editing={editor.isOpen}
          draftFor={draftRangeFor}
          onCreate={(day, range) => editor.openNew(rangeToFields(day, range))}
          onSweepChange={setPhoneSweeping}
        />
      )}

      {/* Frozen day-header row (outside scroll) — desktop only */}
      <div className="hidden md:flex shrink-0 border-b border-border bg-background">
        {/* Spacer matching the time-labels sidebar width */}
        <div className="w-16 shrink-0 border-r border-border" />
        {/* Day headers */}
        <div className="flex-1 grid grid-cols-7">
          {weekDates.map((day, colIdx) => {
            const isToday = day.toDateString() === new Date().toDateString();
            return (
              <div
                key={colIdx}
                className={`border-r border-border/40 h-14 px-3 flex items-center gap-2 select-none ${
                  isToday ? 'bg-primary/5' : ''
                }`}
              >
                <p className={`text-[13px] ${isToday ? 'text-foreground' : 'text-muted-foreground'}`}>
                  {day.toLocaleDateString('en-US', { weekday: 'short' })}
                </p>
                <p className={`text-[17px] font-semibold flex items-center justify-center h-7.5 min-w-7.5 rounded-full ${
                  isToday ? 'bg-primary text-primary-foreground' : 'text-foreground'
                }`}>
                  {day.getDate()}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Tasks due each day, under the day headers — desktop only */}
      {weekDates.some((d) => tasksByDay[d.toLocaleDateString('en-CA')]?.length) && (
        <div className="hidden md:flex shrink-0 border-b border-border bg-background">
          <div className="w-16 shrink-0 border-r border-border flex items-start justify-end pr-3 pt-1.5 text-[11px] text-muted-foreground select-none">
            Tasks
          </div>
          <div className="flex-1 grid grid-cols-7">
            {weekDates.map((day, colIdx) => {
              const dayTasks = tasksByDay[day.toLocaleDateString('en-CA')] ?? [];
              const isToday = day.toDateString() === new Date().toDateString();
              return (
                <div
                  key={colIdx}
                  className={`min-w-0 border-r border-border/40 p-1 ${isToday ? 'bg-primary/5' : ''}`}
                >
                  <CalendarDayTasks date={day.toLocaleDateString('en-CA')} tasks={dayTasks} />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Scrollable timeline area — desktop only */}
      <div
        ref={timelineContainerRef}
        className="hidden md:block flex-1 overflow-y-auto relative timeline-container"
        id="timeline-container"
      >
        {/* Weekly grid wrapper */}
        <div className="relative w-full flex" style={{ height: `${zoomLevel * 24}px` }}>

          {/* Hour labels sidebar */}
          <div className="w-16 h-full border-r border-border bg-card/30 shrink-0 select-none relative z-10">
            {Array.from({ length: 24 }).map((_, hour) => {
              return (
                <div
                  key={hour}
                  className="absolute right-3 text-[11px] text-muted-foreground"
                  style={{ top: `${hour * zoomLevel}px`, transform: 'translateY(-50%)' }}
                >
                  {hourLabel(hour)}
                </div>
              );
            })}
          </div>

          {/* 7 Columns Grid */}
          <div ref={attachTouch} className="flex-1 grid grid-cols-7 h-full relative [-webkit-touch-callout:none]">
            {weekDates.map((day, colIdx) => {
              const isToday = day.toDateString() === new Date().toDateString();
              const dayEvents = positionedEventsByDay[colIdx];
              const dayStr = day.toLocaleDateString('en-CA');
              const draftRange = draftRangeFor(dayStr);

              return (
                <div
                  key={colIdx}
                  className={`h-full border-r border-border/40 relative select-none ${
                    isToday ? 'bg-primary/5' : ''
                  }`}
                  data-day-column={dayStr}
                  {...bindDragCreate(dayStr)}
                >
                  {/* Hourly lines & click listeners */}
                  <div className="absolute inset-0 pointer-events-none">
                    {Array.from({ length: 24 }).map((_, hour) => (
                      <React.Fragment key={hour}>
                        {/* Hour line */}
                        <div
                          className="absolute left-0 right-0 border-t border-border/20"
                          style={{ top: `${hour * zoomLevel}px` }}
                        />
                        {/* Hover highlight; clicks and drags are handled by the column */}
                        <div
                          className="absolute left-0 right-0 hover:bg-secondary/15 cursor-pointer pointer-events-auto"
                          style={{ top: `${hour * zoomLevel}px`, height: `${zoomLevel}px` }}
                        />
                      </React.Fragment>
                    ))}
                  </div>

                  {/* Event Blocks Container */}
                  <div className="absolute inset-0 pointer-events-none">
                    {dayEvents.map((ev) => (
                      <EventBlock key={ev.id} ev={ev} zoomLevel={zoomLevel} density="week" selected={editor.event?.id === ev.id} onOpen={handleOpenEditOverlay} />
                    ))}
                    {dayStr === today && <NowLine zoomLevel={zoomLevel} />}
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
              );
            })}
          </div>

        </div>
      </div>

      <EventEditor editor={editor} tags={tags} popoverRef={editorPopoverRef} />
    </div>
  );
}
