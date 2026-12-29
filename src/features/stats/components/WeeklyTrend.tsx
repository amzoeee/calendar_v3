'use client';

import Link from 'next/link';
import { useState } from 'react';
import SegmentedControl from '@/app/components/SegmentedControl';
import { track } from '@/lib/track';
import { formatHours, sumHours } from '../dayHours';
import { parseDateStr } from '../period';
import type { HoursSpan } from '../server/getStats';
import { TREND_WEEKS, TREND_WEEKS_COOKIE, trendLabel, type TrendWeeks } from '../trend';
import type { TipProps } from './useHoverTip';
import type { TagStyle } from './useTagStyle';

const BAR_HEIGHT = 190;
const OPTIONS = TREND_WEEKS.map((n) => ({ value: n, label: trendLabel(n) }));

// Back/forward reuses the page's first render, so its initialCount can be stale.
let lastCount: TrendWeeks | undefined;

/** The last n weeks as stacked bars. `weeks` is oldest first and ends on the last one shown. */
export default function WeeklyTrend({
  weeks,
  thisWeek,
  initialCount,
  hrefOf,
  style,
  tipProps,
}: {
  weeks: HoursSpan[];
  /** First day of the current week. */
  thisWeek: string;
  initialCount: TrendWeeks;
  hrefOf: (start: string) => string;
  style: TagStyle;
  tipProps: TipProps;
}) {
  const [count, setCount] = useState(() => lastCount ?? initialCount);
  const changeCount = (next: TrendWeeks) => {
    setCount(next);
    lastCount = next;
    document.cookie = `${TREND_WEEKS_COOKIE}=${next}; path=/; max-age=31536000; SameSite=Lax`;
    track('stats.trend_weeks', { weeks: next });
  };

  const shown = weeks.slice(-count);
  const max = Math.max(...shown.map((w) => w.total), 1);
  const labelEvery = count <= 8 ? 1 : count <= 12 ? 2 : 4;

  return (
    <section className="space-y-4.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <h2 className="text-base md:text-lg font-semibold">Last {trendLabel(count)}</h2>
        <div className="grid w-full md:w-auto">
          <SegmentedControl label="Weeks shown" options={OPTIONS} value={count} onChange={changeCount} stretch />
        </div>
      </div>
      <div className={`flex items-end ${count <= 12 ? 'gap-1.5 md:gap-4' : 'gap-0.5 md:gap-1.5'}`}>
        {shown.map((w, i) => {
          const fromEnd = shown.length - 1 - i;
          const isLast = fromEnd === 0;
          const isThisWeek = w.start === thisWeek;
          return (
            <Link key={w.start} href={hrefOf(w.start)} className="group flex-1 min-w-0 flex flex-col gap-2">
              <span
                className={`text-xs text-center text-muted-foreground ${count > 12 ? 'hidden' : count > 8 ? 'hidden md:block' : ''}`}
              >
                {w.total ? formatHours(Math.round(w.total)) : ''}
              </span>
              <span className="flex flex-col-reverse rounded overflow-hidden">
                {style.stack(w.hours).map(([tag, h]) => (
                  <span
                    key={tag}
                    {...tipProps(`${tag}, ${formatHours(h)}`)}
                    className="border-t border-background group-hover:brightness-110"
                    style={{ height: `${(h / sumHours(w.hours)) * (w.total / max) * BAR_HEIGHT}px`, backgroundColor: style.colorOf(tag) }}
                  />
                ))}
              </span>
              <span
                className={`h-4.5 flex text-xs md:text-[13px] whitespace-nowrap ${isLast ? 'justify-end md:justify-center' : 'justify-center'} ${
                  isThisWeek ? 'text-foreground' : 'text-muted-foreground'
                }`}
              >
                {fromEnd % labelEvery === 0 && (
                  <span className={fromEnd % (labelEvery * 2) === 0 ? '' : 'hidden md:inline'}>
                    {isThisWeek
                      ? 'This week'
                      : parseDateStr(w.start).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                  </span>
                )}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
