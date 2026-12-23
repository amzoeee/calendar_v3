'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { track } from '@/lib/track';
import { WEEKDAYS_ONLY_PARAM } from '../href';

const STATS_DATE_PAGE = /^\/stats\/\d{4}-/;

/** Leaves weekends out of the stats. Shows only on the Stats page. */
export default function WeekdaysOnlyToggle({ className = '' }: { className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  if (!STATS_DATE_PAGE.test(pathname)) return null;

  const on = params.get(WEEKDAYS_ONLY_PARAM) === 'true';
  const toggle = () => {
    track('stats.weekdays_only', { on: !on });
    const next = new URLSearchParams(params);
    if (on) next.delete(WEEKDAYS_ONLY_PARAM);
    else next.set(WEEKDAYS_ONLY_PARAM, 'true');
    router.push(`${pathname}?${next}`);
  };

  return (
    <label className={`flex items-center gap-2.5 text-sm cursor-pointer select-none ${className}`}>
      <input type="checkbox" checked={on} onChange={toggle} className="h-4 w-4 accent-primary cursor-pointer" />
      Weekdays only
    </label>
  );
}
