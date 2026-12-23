'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { getNavLinks } from './navLinks';
import type { CalendarView } from './calendarView';

/** Links to the main pages, with Calendar going to the view used last. */
export function useNavLinks(todayStr: string, initialView: CalendarView) {
  const pathname = usePathname();
  // The layout isn't rendered again between pages, so its view goes stale.
  const [view, setView] = useState(initialView);
  const current = pathname.startsWith('/weekly/') ? 'week' : pathname.startsWith('/calendar/') ? 'day' : view;
  if (current !== view) setView(current);
  return getNavLinks(pathname, todayStr, current);
}
