'use client';

import { hoursLabel, type NameStats } from '@/lib/lifetime';
import { useHoverTip } from '@/features/stats/components/useHoverTip';
import { weekdayOrder, type WeekStart } from '@/lib/week';

const MONTH_PX = 64;
const WEEKDAY_PX = 44;
const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

const monthLabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

export function MonthlyBars({ monthly, color }: { monthly: NameStats['monthly']; color: string }) {
  const { tipProps, tip } = useHoverTip();
  const max = Math.max(...monthly.map((m) => m.hours), 1 / 60);
  return (
    <div>
      <div className={`flex ${monthly.length > 30 ? 'gap-px' : 'gap-0.75'}`} style={{ height: MONTH_PX }}>
        {monthly.map((m) => (
          <span
            key={m.month.getTime()}
            {...tipProps(`${monthLabel(m.month)}, ${m.hours > 0 ? hoursLabel(m.hours * 60) : 'none'}`)}
            className="flex-1 flex items-end"
          >
            <span
              className="w-full min-h-px rounded-[2px]"
              style={{ height: (m.hours / max) * MONTH_PX, backgroundColor: color, opacity: m.hours > 0 ? 1 : 0.4 }}
            />
          </span>
        ))}
      </div>
      <div className="flex justify-between mt-1.5 text-[11px] md:text-xs text-muted-foreground">
        <span>{monthLabel(monthly[0].month)}</span>
        {monthly.length > 1 && <span>{monthLabel(monthly[monthly.length - 1].month)}</span>}
      </div>
      {tip}
    </div>
  );
}

export function WeekdayBars({ minutes, weekStart, color }: { minutes: number[]; weekStart: WeekStart; color: string }) {
  const { tipProps, tip } = useHoverTip();
  const max = Math.max(...minutes, 1);
  return (
    <div className="flex items-end gap-2">
      {weekdayOrder(weekStart).map((d) => (
        <span
          key={d}
          {...tipProps(`${WEEKDAYS[d]}, ${minutes[d] ? hoursLabel(minutes[d]) : 'none'}`)}
          className="flex-1 flex flex-col gap-1.5 text-center text-[11px] md:text-xs text-muted-foreground"
        >
          <span
            className="min-h-px rounded-[3px]"
            style={{ height: (minutes[d] / max) * WEEKDAY_PX, backgroundColor: color, opacity: minutes[d] ? 1 : 0.4 }}
          />
          {WEEKDAYS[d][0]}
        </span>
      ))}
      {tip}
    </div>
  );
}
