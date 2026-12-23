'use client';

import Link from 'next/link';
import type { CalendarView } from './calendarView';
import { NAV_ITEMS } from './navItems';
import { useNavLinks } from './useNavLinks';

/**
 * Sidebar navigation. Date-bearing links keep the date you're looking at, and
 * Calendar reopens whichever of Day / Week you used last.
 */
export default function SidebarNav({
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
    <nav className="px-3 space-y-0.5">
      {NAV_ITEMS.map(({ key, label, Icon }) => {
        const active = isActive(key);
        return (
          <Link
            key={key}
            href={hrefs[key]}
            title={label}
            aria-current={active ? 'page' : undefined}
            className={`h-10 flex items-center gap-3 px-3 group-data-[collapsed=true]/sidebar:justify-center rounded-lg text-[15px] font-medium transition-colors ${
              active
                ? 'bg-secondary text-foreground'
                : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground'
            }`}
          >
            <Icon className={`h-[18px] w-[18px] ${active ? 'text-primary' : ''}`} />
            <span className="flex-1 group-data-[collapsed=true]/sidebar:sr-only">{label}</span>
            {key === 'tasks' && dueCount > 0 && (
              <span aria-label={`${dueCount} due`} className="text-[13px] text-muted-foreground group-data-[collapsed=true]/sidebar:hidden">
                {dueCount}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
