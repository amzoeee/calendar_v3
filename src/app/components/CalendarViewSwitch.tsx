'use client';

import { segment, SEGMENTS } from '@/app/components/buttonStyles';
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
    <div className={`${SEGMENTS} max-md:hidden`}>
      {VIEWS.map(({ key, label }) => (
        <Link
          key={key}
          href={calendarHref(key, date)}
          aria-current={active === key ? 'page' : undefined}
          className={`${segment(active === key)} px-3 text-sm`}
        >
          {label}
        </Link>
      ))}
    </div>
  );
}
