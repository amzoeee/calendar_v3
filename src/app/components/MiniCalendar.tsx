'use client';

import React from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { DEFAULT_WEEK_START, type WeekStart } from '@/lib/week';
import { track } from '@/lib/track';
import CalendarMonth, { toDateStr } from './CalendarMonth';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Date-bearing views the mini calendar can navigate within.
const DATE_VIEWS = ['calendar', 'weekly', 'stats'];
// Views with no date of their own where the mini calendar still shows; day
// clicks there open the daily view.
const DATELESS_VIEWS = ['tasks'];

/**
 * Google-Calendar-style mini month for the sidebar. Clicking a day jumps to
 * that date, preserving whichever date-bearing view you're currently on
 * (daily / weekly / stats). On Tasks, day clicks open the daily view.
 */
export default function MiniCalendar({ weekStart = DEFAULT_WEEK_START }: { weekStart?: WeekStart }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const segments = pathname.split('/').filter(Boolean);
  const isDateView = DATE_VIEWS.includes(segments[0]);
  const view = isDateView ? segments[0] : 'calendar';
  // Lifetime is under Stats but has no date.
  const hasDate = DATE_RE.test(segments[1] ?? '');
  const selectedStr = hasDate ? segments[1] : toDateStr(new Date());

  // Don't render on pages without a date, unless explicitly opted in.
  if (!isDateView && !DATELESS_VIEWS.includes(segments[0])) return null;

  const showsWeek = hasDate && (view === 'weekly' || (view === 'stats' && (searchParams.get('period') ?? 'week') === 'week'));

  const handleDayClick = (dateStr: string) => {
    track('nav.mini_calendar');
    // Stats keeps its period and weekday filter.
    const query = view === 'stats' && hasDate ? window.location.search : '';
    router.push(`/${view}/${dateStr}${query}`);
  };

  return (
    <div className="mx-3 mt-5 px-2 pt-5 border-t border-border">
      <CalendarMonth selected={selectedStr} onSelect={handleDayClick} weekStart={weekStart} wholeWeek={showsWeek} />
    </div>
  );
}
