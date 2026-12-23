'use client';

import { useState } from 'react';
import SegmentedControl from '@/app/components/SegmentedControl';
import { groupTagHours, HOURS_MODE_COOKIE, type HoursMode } from '@/lib/tagHours';
import { track } from '@/lib/track';
import { formatHours, type Hours } from '../dayHours';
import type { StatsTag, TagStyle } from './useTagStyle';

const MODES: { value: HoursMode; label: string }[] = [
  { value: 'range', label: 'Weekly' },
  { value: 'day', label: 'Daily' },
];

// Back/forward reuses the page's first render, so its initialMode can be stale.
let lastMode: HoursMode | undefined;

function Row({ name, color, hours, share, nested }: { name: string; color: string; hours: number; share: number; nested: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_5rem_3.5rem] sm:grid-cols-[12.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 sm:gap-5 h-10 border-b border-border text-[13px] sm:text-sm">
      <span className={`flex items-center gap-2.5 min-w-0 ${nested ? 'pl-5 text-muted-foreground' : ''}`}>
        <span className="h-2.5 w-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: color }} />
        <span className="truncate">{name}</span>
      </span>
      <span className="h-2 rounded bg-card overflow-hidden">
        <span className="block h-full rounded" style={{ width: `${share * 100}%`, backgroundColor: color }} />
      </span>
      <span className={`text-right ${nested ? 'text-muted-foreground' : 'font-semibold'}`}>{formatHours(hours)}</span>
    </div>
  );
}

/**
 * Hours per tag, subtags under their parent. `weekly` is the per-week figure;
 * daily averages over the days that have events.
 */
export default function HoursByTag({
  hours,
  weekly,
  daily,
  initialMode,
  tags,
  style,
}: {
  hours: Hours;
  /** What to multiply the period's hours by for each mode. */
  weekly: number;
  daily: number;
  initialMode: HoursMode;
  tags: StatsTag[];
  style: TagStyle;
}) {
  const [mode, setMode] = useState(() => lastMode ?? initialMode);
  const changeMode = (next: HoursMode) => {
    setMode(next);
    lastMode = next;
    document.cookie = `${HOURS_MODE_COOKIE}=${next}; path=/; max-age=31536000; SameSite=Lax`;
    track('stats.hours_mode', { mode: next });
  };

  const scale = mode === 'day' ? daily : weekly;
  const groups = groupTagHours(hours, tags);
  const max = groups[0]?.total ?? 1;

  return (
    <section className="space-y-3.5">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-base md:text-lg font-semibold">Hours by tag</h2>
        <SegmentedControl label="Hours by tag" options={MODES} value={mode} onChange={changeMode} />
      </div>
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">No events logged.</p>
      ) : (
        <div>
          {groups.map((g) => (
            <div key={g.root}>
              <Row name={g.root} color={style.colorOf(g.root)} hours={g.total * scale} share={g.total / max} nested={false} />
              {g.members
                .filter((m) => m !== g.root)
                .map((m) => (
                  <Row key={m} name={m} color={style.colorOf(m)} hours={hours[m] * scale} share={hours[m] / max} nested />
                ))}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
