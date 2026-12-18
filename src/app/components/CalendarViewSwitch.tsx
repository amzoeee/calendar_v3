'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { CALENDAR_VIEW_COOKIE, calendarHref, type CalendarView } from './calendarView';

const VIEWS: { key: CalendarView; label: string }[] = [
  { key: 'day', label: 'Day' },
  { key: 'week', label: 'Week' },
];

/** Day / Week toggle for the calendar header. `date` is where the other view opens. */
export default function CalendarViewSwitch({ active, date }: { active: CalendarView; date: string }) {
  useEffect(() => {
    document.cookie = `${CALENDAR_VIEW_COOKIE}=${active}; path=/; max-age=31536000; samesite=lax`;
  }, [active]);

  return (
    <div className="hidden md:flex items-center gap-0.5 p-0.5 bg-card border border-border rounded-lg">
      {VIEWS.map(({ key, label }) => (
        <Link
          key={key}
          href={calendarHref(key, date)}
          aria-current={active === key ? 'page' : undefined}
          className={`px-3 py-1 text-sm font-medium rounded-md transition ${
            active === key ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          {label}
        </Link>
      ))}
    </div>
  );
}
