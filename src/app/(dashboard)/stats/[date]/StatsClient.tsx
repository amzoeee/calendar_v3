'use client';

import { useEffect } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { isInsideModal } from '@/app/components/ConfirmDialog';
import SegmentedControl from '@/app/components/SegmentedControl';
import PhoneHeader from '@/app/components/phone/PhoneHeader';
import { PHONE_ICON_BUTTON } from '@/app/components/phone/phoneIconButton';
import PhoneTodayButton from '@/app/components/phone/PhoneTodayButton';
import DayRibbons from '@/features/stats/components/DayRibbons';
import HoursByTag from '@/features/stats/components/HoursByTag';
import SpanBars from '@/features/stats/components/SpanBars';
import { useHoverTip } from '@/features/stats/components/useHoverTip';
import { useTagStyle, type StatsTag } from '@/features/stats/components/useTagStyle';
import WeekdaysOnlyToggle from '@/features/stats/components/WeekdaysOnlyToggle';
import WeeklyTrend from '@/features/stats/components/WeeklyTrend';
import { statsHref } from '@/features/stats/href';
import { PERIOD_LABELS, periodRange, PERIODS, periodTitle, shiftPeriod, type Period } from '@/features/stats/period';
import type { StatsData } from '@/features/stats/server/getStats';
import type { TrendWeeks } from '@/features/stats/trend';
import type { HoursMode } from '@/lib/tagHours';
import { track } from '@/lib/track';
import { useDateNavigation } from '@/lib/useDateNavigation';
import { usePreservedScroll } from '@/lib/usePreservedScroll';
import { useSwipeNavigation } from '@/lib/useSwipeNavigation';
import type { WeekStart } from '@/lib/week';

const PERIOD_OPTIONS = PERIODS.map((p) => ({ value: p, label: PERIOD_LABELS[p] }));
const ARROW = 'p-2 rounded-lg hover:bg-secondary text-foreground transition cursor-pointer';

interface StatsClientProps {
  date: string;
  period: Period;
  weekdaysOnly: boolean;
  weekStart: WeekStart;
  today: string;
  stats: StatsData;
  tags: StatsTag[];
  initialHoursMode: HoursMode;
  initialTrendWeeks: TrendWeeks;
}

export default function StatsClient({
  date,
  period,
  weekdaysOnly,
  weekStart,
  today,
  stats,
  tags,
  initialHoursMode,
  initialTrendWeeks,
}: StatsClientProps) {
  // `active` runs ahead of the rendered page while paging is debounced.
  const { active, navigateTo } = useDateNavigation(date, (d) => statsHref(d, period, weekdaysOnly));
  const range = periodRange(active, period, weekStart);
  const page = (n: number) => navigateTo(shiftPeriod(active, period, n));

  const changePeriod = (next: Period) => {
    track('stats.preset', { preset: next });
    navigateTo(active, statsHref(active, next, weekdaysOnly));
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.metaKey || e.ctrlKey || isInsideModal(e.target)) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      track('nav.keyboard');
      navigateTo(shiftPeriod(active, period, e.key === 'ArrowLeft' ? -1 : 1));
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [navigateTo, active, period]);

  const swipeRef = useSwipeNavigation<HTMLDivElement>({
    onSwipeLeft: () => page(1),
    onSwipeRight: () => page(-1),
    enabled: true,
  });
  const scrollRef = usePreservedScroll<HTMLDivElement>('stats:main-column');

  const style = useTagStyle(tags);
  const { tipProps, tip } = useHoverTip();
  const weekHref = (start: string) => statsHref(start, 'week', weekdaysOnly);

  // One week shows its own total; longer periods show an average week.
  const perDay = stats.loggedDays ? 1 / stats.loggedDays : 0;
  const perWeek = period === 'week' ? 1 : perDay * (weekdaysOnly ? 5 : 7);

  return (
    <div ref={swipeRef} className="flex-1 min-h-0 flex flex-col">
      <header className="md:hidden shrink-0 border-b border-border pb-3">
        <PhoneHeader title={periodTitle(range, period, true)}>
          {(today < range.start || today > range.end) && <PhoneTodayButton today={today} onClick={() => navigateTo(today)} />}
          <button type="button" onClick={() => page(-1)} aria-label={`Previous ${period}`} className={PHONE_ICON_BUTTON}>
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button type="button" onClick={() => page(1)} aria-label={`Next ${period}`} className={PHONE_ICON_BUTTON}>
            <ChevronRight className="h-5 w-5" />
          </button>
        </PhoneHeader>
        <div className="px-4">
          <SegmentedControl label="Period" options={PERIOD_OPTIONS} value={period} onChange={changePeriod} stretch />
        </div>
      </header>

      <header className="hidden md:flex shrink-0 border-b border-border px-6 py-3 items-center gap-1">
        <button
          type="button"
          onClick={() => navigateTo(today)}
          className="h-9 px-3 mr-1 rounded-lg bg-card border border-border text-sm font-medium hover:bg-secondary transition cursor-pointer"
        >
          Today
        </button>
        <button type="button" onClick={() => page(-1)} aria-label={`Previous ${period}`} className={ARROW}>
          <ChevronLeft className="h-5 w-5" />
        </button>
        <button type="button" onClick={() => page(1)} aria-label={`Next ${period}`} className={ARROW}>
          <ChevronRight className="h-5 w-5" />
        </button>
        <h1 className="flex-1 min-w-0 truncate ml-2 text-xl font-semibold tracking-tight">{periodTitle(range, period)}</h1>
        <SegmentedControl label="Period" options={PERIOD_OPTIONS} value={period} onChange={changePeriod} />
      </header>

      {/* `min-h-0` keeps the scroll here rather than on <main>, whose scrollbar phones draw themselves. */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto">
        <div className="px-4 py-6 md:px-9 md:py-8 space-y-10 md:space-y-12">
          <section className="space-y-4.5">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-base md:text-lg font-semibold">Your {period}</h2>
              {/* The sidebar has this on desktop. */}
              <WeekdaysOnlyToggle className="md:hidden text-xs gap-1.5! text-muted-foreground" />
            </div>
            {stats.days && (
              <DayRibbons days={stats.days} today={today} compact={period === 'month'} style={style} tipProps={tipProps} />
            )}
            {stats.spans && (
              <SpanBars
                spans={stats.spans}
                unit={period === 'year' ? 'month' : 'week'}
                today={today}
                hrefOf={(start) => statsHref(start, period === 'year' ? 'month' : 'week', weekdaysOnly)}
                style={style}
                tipProps={tipProps}
              />
            )}
          </section>

          <HoursByTag
            hours={stats.hours}
            weekly={perWeek}
            daily={perDay}
            initialMode={initialHoursMode}
            tags={tags}
            style={style}
          />

          <WeeklyTrend
            weeks={stats.weeks}
            thisWeek={periodRange(today, 'week', weekStart).start}
            initialCount={initialTrendWeeks}
            hrefOf={weekHref}
            style={style}
            tipProps={tipProps}
          />
        </div>
      </div>
      {tip}
    </div>
  );
}
