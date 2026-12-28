'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { SearchTag } from '@/features/search/types';
import type { SubtagDisplay } from '@/lib/tags';
import { DEFAULT_WEEK_START, type WeekStart } from '@/lib/week';
import { useMinuteClock } from '@/lib/useMinuteClock';

interface Shell {
  username: string;
  /** The viewer's date when the page was rendered. */
  todayStr: string;
  weekStart: WeekStart;
  /** Imported events waiting for review. */
  pendingCount: number;
  /** For the colors in search results. */
  tags: SearchTag[];
  subtagDisplay: SubtagDisplay;
}

const ShellContext = createContext<Shell>({
  username: '',
  todayStr: '',
  weekStart: DEFAULT_WEEK_START,
  pendingCount: 0,
  tags: [],
  subtagDisplay: 'child',
});

/** What the phone headers need from the layout. */
export default function PhoneShell({
  children,
  username,
  todayStr,
  weekStart,
  pendingCount,
  tags,
  subtagDisplay,
}: Shell & { children: ReactNode }) {
  const shell = useMemo(
    () => ({ username, todayStr, weekStart, pendingCount, tags, subtagDisplay }),
    [username, todayStr, weekStart, pendingCount, tags, subtagDisplay],
  );
  return <ShellContext value={shell}>{children}</ShellContext>;
}

export const usePhoneShell = () => useContext(ShellContext);

/** Today as 'YYYY-MM-DD', rolling over at midnight. */
export function useToday(): string {
  const { todayStr } = usePhoneShell();
  return useMinuteClock()?.toLocaleDateString('en-CA') ?? todayStr;
}
