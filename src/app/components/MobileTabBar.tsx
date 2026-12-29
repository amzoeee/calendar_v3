'use client';

import Link from 'next/link';
import type { CalendarView } from './calendarView';
import { NAV_ITEMS } from './navItems';
import { useNavLinks } from './useNavLinks';

/** The sidebar's pages as tabs, on phones. Settings is the initial in each header. */
export default function MobileTabBar({
  todayStr,
  calendarView,
  dueCount = 0,
}: {
  todayStr: string;
  calendarView: CalendarView;
  dueCount?: number;
}) {
  const { hrefs, isActive } = useNavLinks(todayStr, calendarView);

  return (
    <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 h-[calc(3.5rem+env(safe-area-inset-bottom))] bg-sidebar border-t border-border flex pb-[env(safe-area-inset-bottom)]">
      {NAV_ITEMS.map(({ key, label, Icon }) => {
        const active = isActive(key);
        return (
          <Link
            key={key}
            href={hrefs[key]}
            aria-current={active ? 'page' : undefined}
            className={`flex-1 flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              active ? 'text-foreground' : 'text-muted-foreground'
            }`}
          >
            <span className="relative">
              <Icon className={`h-5 w-5 ${active ? 'text-primary' : ''}`} />
              {key === 'tasks' && dueCount > 0 && (
                <span
                  aria-label={`${dueCount} due`}
                  className="absolute left-3 -top-1.5 min-w-4 h-4 px-1 rounded-full bg-muted text-foreground text-[10px] font-semibold leading-4 text-center"
                >
                  {dueCount}
                </span>
              )}
            </span>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
