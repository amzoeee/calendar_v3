'use client';

import DateInput from '@/app/components/DateInput';
import SegmentedControl from '@/app/components/SegmentedControl';
import Select from '@/app/components/Select';
import { dateOfColumnStr, type LifetimeRange } from '@/lib/lifetime';

interface RangeProps {
  range: LifetimeRange;
  // The columns currently shown, used to prefill a custom range.
  firstDay: number;
  lastDay: number;
  onChange: (range: LifetimeRange) => void;
}

const PRESETS: { value: LifetimeRange['kind']; label: string }[] = [
  { value: 'all', label: 'All time' },
  { value: 'year', label: 'This year' },
  { value: 'custom', label: 'Custom' },
];

// DateInput emits years as they're typed ("0002"); wait for a real one.
const isComplete = (v: string) => v >= '1970-01-01';

/** All time, this year or custom: a row of buttons, or a dropdown where there's no room for one. */
export function RangePresets({ range, firstDay, lastDay, onChange, compact = false }: RangeProps & { compact?: boolean }) {
  const pick = (kind: LifetimeRange['kind']) => {
    if (kind === range.kind) return;
    onChange(kind === 'custom' ? { kind, from: dateOfColumnStr(firstDay), to: dateOfColumnStr(lastDay) } : { kind });
  };
  return compact ? (
    <Select
      value={range.kind}
      options={PRESETS}
      onChange={pick}
      aria-label="Range"
      className="h-8.5 px-3 mr-1 rounded-lg bg-card border border-border text-xs font-medium cursor-pointer"
    />
  ) : (
    <SegmentedControl label="Range" options={PRESETS} value={range.kind} onChange={pick} />
  );
}

/** The two ends of a custom range; nothing for the presets. */
export function RangeDates({ range, onChange, className = '' }: Pick<RangeProps, 'range' | 'onChange'> & { className?: string }) {
  if (range.kind !== 'custom') return null;
  // Moving one end past the other drags the other along.
  const setFrom = (from: string) => {
    if (isComplete(from)) onChange({ kind: 'custom', from, to: from > range.to ? from : range.to });
  };
  const setTo = (to: string) => {
    if (isComplete(to)) onChange({ kind: 'custom', from: to < range.from ? to : range.from, to });
  };
  const field =
    'h-8.5 w-27 px-2 rounded-lg bg-card border border-border text-center text-[13px] text-foreground focus:outline-none focus:ring-1 focus:ring-primary';
  return (
    <div className={`flex items-center gap-2 text-muted-foreground ${className}`}>
      <DateInput value={range.from} onChange={setFrom} aria-label="Start date" className={field} />–
      <DateInput value={range.to} onChange={setTo} aria-label="End date" className={field} />
    </div>
  );
}
