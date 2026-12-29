export type CalendarView = 'day' | 'week';

// Remembers the last calendar view so the sidebar's Calendar link reopens it.
export const CALENDAR_VIEW_COOKIE = 'calendar-view';

export function parseCalendarView(value: string | undefined): CalendarView {
  return value === 'week' ? 'week' : 'day';
}

export function calendarHref(view: CalendarView, date: string): string {
  return view === 'week' ? `/weekly/${date}` : `/calendar/${date}`;
}
