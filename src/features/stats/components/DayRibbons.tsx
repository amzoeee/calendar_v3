'use client';

import { clockRangeLabel } from '@/lib/clockLabel';
import { coveredMinutes } from '@/lib/coveredMinutes';
import { useMinuteClock } from '@/lib/useMinuteClock';
import { formatHours, type DaySegment } from '../dayHours';
import { parseDateStr } from '../period';
import PeriodRow from './PeriodRow';
import type { TipProps } from './useHoverTip';
import type { TagStyle } from './useTagStyle';

const TICKS = [
  { at: 0, label: '12am', shift: '0' },
  { at: 6, label: '6am', shift: '-50%' },
  { at: 12, label: 'noon', shift: '-50%' },
  { at: 18, label: '6pm', shift: '-50%' },
  { at: 24, label: '12am', shift: '-100%' },
];
const pct = (min: number) => `${(min / 1440) * 100}%`;

/** Each day as a midnight-to-midnight strip of its events. */
export default function DayRibbons({
  days,
  today,
  compact,
  style,
  tipProps,
}: {
  days: { date: string; segments: DaySegment[] }[];
  today: string;
  compact: boolean;
  style: TagStyle;
  tipProps: TipProps;
}) {
  const now = useMinuteClock();

  return (
    <div className={compact ? 'space-y-1' : 'space-y-2.5'}>
      <div className="flex gap-2.5 md:gap-4" aria-hidden="true">
        <div className="w-12 md:w-18 shrink-0" />
        <div className="relative flex-1 h-4 text-[11px] md:text-xs text-muted-foreground">
          {TICKS.map((t) => (
            <span key={t.at} className="absolute" style={{ left: pct(t.at * 60), transform: `translateX(${t.shift})` }}>
              {t.label}
            </span>
          ))}
        </div>
        <div className="w-11 md:w-16 shrink-0" />
      </div>
      {days.map(({ date, segments }) => {
        const minutes = coveredMinutes(segments);
        const d = parseDateStr(date);
        return (
          <PeriodRow
            key={date}
            href={`/calendar/${date}`}
            label={`${d.toLocaleDateString('en-US', { weekday: 'short' })} ${d.getDate()}`}
            total={minutes ? formatHours(minutes / 60) : ''}
            current={date === today}
            compact={compact}
          >
            {segments.map((s, i) => (
              <span
                key={i}
                {...tipProps(`${s.title}, ${clockRangeLabel(s.startMin, s.endMin)}`)}
                className="absolute inset-y-0 border-r border-background hover:brightness-115"
                style={{ left: pct(s.startMin), width: pct(s.endMin - s.startMin), backgroundColor: style.colorOf(s.tag) }}
              />
            ))}
            {date === today && now && (
              <span
                className="absolute inset-y-0 w-0.5 bg-primary pointer-events-none"
                style={{ left: pct(now.getHours() * 60 + now.getMinutes()) }}
              />
            )}
          </PeriodRow>
        );
      })}
    </div>
  );
}
