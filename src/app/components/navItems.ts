import { Calendar, ChartColumn, History, ListChecks, type LucideIcon } from 'lucide-react';
import type { NavKey } from './navLinks';

/** The main pages, in order, for the sidebar and the phone tabs. */
export const NAV_ITEMS: { key: NavKey; label: string; Icon: LucideIcon }[] = [
  { key: 'calendar', label: 'Calendar', Icon: Calendar },
  { key: 'stats', label: 'Stats', Icon: ChartColumn },
  { key: 'lifetime', label: 'Lifetime', Icon: History },
  { key: 'tasks', label: 'Tasks', Icon: ListChecks },
];
