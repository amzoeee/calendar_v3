'use client';

import { formatHours, sumHours } from '../dayHours';
import { parseDateStr } from '../period';
import type { HoursSpan } from '../server/getStats';
import PeriodRow from './PeriodRow';
import type { TipProps } from './useHoverTip';
import type { TagStyle } from './useTagStyle';

/** A quarter's weeks or a year's months as bars of hours by tag. */
export default function SpanBars({
  spans,
  unit,
  today,
  hrefOf,
  style,
  tipProps,
}: {
  spans: HoursSpan[];
  unit: 'week' | 'month';
  today: string;
  hrefOf: (start: string) => string;
  style: TagStyle;
  tipProps: TipProps;
}) {
  const max = Math.max(...spans.map((s) => s.total), 1);
  const currentStart = spans.findLast((s) => s.start <= today)?.start;

  return (
    <div className="space-y-2.5">
      {spans.map((span) => (
        <PeriodRow
          key={span.start}
          href={hrefOf(span.start)}
          label={parseDateStr(span.start).toLocaleDateString(
            'en-US',
            unit === 'week' ? { month: 'short', day: 'numeric' } : { month: 'short' },
          )}
          total={span.total ? formatHours(Math.round(span.total)) : ''}
          current={span.start === currentStart}
        >
          <div className="flex h-full" style={{ width: `${(span.total / max) * 100}%` }}>
            {style.stack(span.hours).map(([tag, h]) => (
              <span
                key={tag}
                {...tipProps(`${tag}, ${formatHours(h)}`)}
                className="h-full border-r border-background hover:brightness-115"
                style={{ width: `${(h / sumHours(span.hours)) * 100}%`, backgroundColor: style.colorOf(tag) }}
              />
            ))}
          </div>
        </PeriodRow>
      ))}
    </div>
  );
}
