import { calendarHref, type CalendarView } from './calendarView';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Calendar covers both Day and Week; the sidebar shows it, the mobile tab bar
// shows Day and Week separately.
export type NavKey = 'calendar' | 'day' | 'week' | 'stats' | 'lifetime' | 'tasks' | 'settings';

function currentKey(segments: string[]): NavKey | null {
  switch (segments[0]) {
    case 'calendar':
      return 'day';
    case 'weekly':
      return 'week';
    case 'stats':
      return segments[1] === 'lifetime' ? 'lifetime' : 'stats';
    case 'tasks':
    case 'settings':
      return segments[0];
    default:
      return null;
  }
}

/**
 * Shared by SidebarNav (desktop) and MobileTabBar (mobile) so the currently-viewed
 * date carries across view switches (e.g. calendar/2026-08-15 -> weekly/2026-08-15)
 * consistently in both places. Falls back to `todayStr` when the current page
 * carries no date (e.g. Settings).
 */
export function getNavLinks(
  pathname: string,
  todayStr: string,
  calendarView: CalendarView = 'day',
): { hrefs: Record<NavKey, string>; isActive: (key: NavKey) => boolean } {
  const segments = pathname.split('/').filter(Boolean);
  const date = segments[1] && DATE_RE.test(segments[1]) ? segments[1] : todayStr;
  const current = currentKey(segments);

  const hrefs: Record<NavKey, string> = {
    calendar: calendarHref(calendarView, date),
    day: calendarHref('day', date),
    week: calendarHref('week', date),
    stats: `/stats/${date}`,
    lifetime: '/stats/lifetime',
    // Tasks carries no date. /tasks forwards to whichever list you had first.
    tasks: '/tasks',
    settings: '/settings',
  };

  const isActive = (key: NavKey) =>
    key === 'calendar' ? current === 'day' || current === 'week' : current === key;

  return { hrefs, isActive };
}
