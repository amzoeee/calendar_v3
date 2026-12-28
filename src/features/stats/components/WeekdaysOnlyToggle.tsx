'use client';

import { startTransition, useOptimistic } from 'react';
import { useRouter } from 'next/navigation';
import { track } from '@/lib/track';
import { WEEKDAYS_ONLY_COOKIE } from '../weekdaysOnly';

/** Leaves weekends out of the stats. */
export default function WeekdaysOnlyToggle({ on }: { on: boolean }) {
  const router = useRouter();
  const [checked, setChecked] = useOptimistic(on);

  const toggle = () =>
    startTransition(() => {
      const next = !checked;
      track('stats.weekdays_only', { on: next });
      setChecked(next);
      document.cookie = `${WEEKDAYS_ONLY_COOKIE}=${next ? 1 : 0}; path=/; max-age=31536000; SameSite=Lax`;
      router.refresh();
    });

  return (
    <label className="flex items-center gap-1.5 md:gap-2 text-xs md:text-sm text-muted-foreground cursor-pointer select-none">
      <input type="checkbox" checked={checked} onChange={toggle} className="h-4 w-4 accent-primary cursor-pointer" />
      Weekdays only
    </label>
  );
}
