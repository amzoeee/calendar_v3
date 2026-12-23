'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { clockLabel } from '@/lib/clockLabel';
import { hoursLabel, type NameStats } from '@/lib/lifetime';
import { formatDateInputValue } from '@/lib/timezone';
import type { WeekStart } from '@/lib/week';
import BulkEdit, { type BulkResult, type BulkTarget } from './BulkEdit';
import EventRows, { type EventRow } from './EventRows';
import { eventTime, startOf } from './eventTime';
import { MonthlyBars, WeekdayBars } from './StatBars';
import type { LifetimeModel, LifetimeTag } from './useLifetimeData';

const MS_PER_DAY = 86_400_000;
const QUIET = 'h-8 px-2 rounded-lg text-[13px] font-medium text-muted-foreground hover:bg-card hover:text-foreground cursor-pointer';

const dateLabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

function daysAgo(d: Date): string {
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const n = Math.round((midnight(new Date()) - midnight(d)) / MS_PER_DAY);
  return n === 0 ? 'Today' : n === 1 ? 'Yesterday' : `${days(n)} ago`;
}

function Block({ title, aside, children }: { title: string; aside?: string | null; children: ReactNode }) {
  return (
    <section className="border-t border-border pt-3.5 pb-4">
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <h3 className="text-[13px] md:text-sm font-semibold">{title}</h3>
        {aside && <span className="text-xs md:text-[13px] text-muted-foreground">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** Everything about the selected tag, event or search. */
export default function LifetimeDetails({
  model,
  name,
  color,
  backLabel,
  onBack,
  event,
  parts,
  part,
  onPart,
  stats,
  events,
  eventsTitle,
  shareOf,
  weekStart,
  bulkTarget,
  tags,
  onBulkApplied,
}: {
  model: LifetimeModel;
  name: string;
  color: string;
  backLabel: string;
  onBack: () => void;
  /** The one event that was clicked. */
  event: number | null;
  /** Names inside the title, which can be looked at on their own. */
  parts: string[];
  part: string | null;
  onPart: (part: string | null) => void;
  stats: NameStats | null;
  events: EventRow[];
  eventsTitle: string;
  /** Name of the tag `stats.topTag` is a share of, when that's worth showing. */
  shareOf: string | null;
  weekStart: WeekStart;
  bulkTarget: BulkTarget | null;
  tags: LifetimeTag[];
  onBulkApplied: (result: BulkResult) => void;
}) {
  const { data } = model;
  const [editing, setEditing] = useState(false);
  const picked = event === null ? null : { ...eventTime(data, event), date: formatDateInputValue(startOf(data, event)) };

  const totals = stats && [
    [hoursLabel(stats.totalMin), 'total'],
    [stats.count.toLocaleString('en-US'), stats.count === 1 ? 'time' : 'times'],
    [hoursLabel(stats.avgMin), 'average'],
    [hoursLabel(stats.perWeekMin), 'per week'],
  ];
  const facts = stats && [
    ['Longest', `${hoursLabel(data.durations[stats.longestEvent])}, ${dateLabel(startOf(data, stats.longestEvent))}`],
    ['First', dateLabel(startOf(data, stats.firstEvent))],
    ['Last', daysAgo(startOf(data, stats.lastEvent))],
    ['Longest streak', days(stats.longestStreak)],
    ['Longest break', days(stats.longestGapDays)],
    ...(shareOf && stats.topTag ? [[`Share of ${shareOf}`, `${Math.round(stats.topTag.share * 100)}%`]] : []),
  ];

  return (
    <div>
      <div className="flex items-center justify-between gap-2 -mt-1 -mx-2 mb-2">
        <button type="button" onClick={onBack} className={`${QUIET} min-w-0 flex items-center gap-1 pl-1!`}>
          <ChevronLeft className="h-4 w-4 shrink-0" />
          <span className="truncate">{backLabel}</span>
        </button>
        {bulkTarget && (
          <button type="button" onClick={() => setEditing((e) => !e)} aria-expanded={editing} className={`${QUIET} shrink-0`}>
            Rename or retag
          </button>
        )}
      </div>

      <h2 className="flex items-baseline gap-2.5 mb-4 text-[17px] md:text-xl font-semibold tracking-tight">
        <span className="shrink-0 h-3 w-3 rounded" style={{ backgroundColor: color }} />
        <span className="min-w-0 wrap-anywhere">{name}</span>
      </h2>

      {picked && (
        <div className="flex items-center justify-between gap-3 mb-5 py-2.5 pl-3.5 pr-3 rounded-[10px] bg-secondary">
          <div className="min-w-0">
            <p className="text-[13px] md:text-sm font-semibold">{picked.day}</p>
            <p className="mt-0.5 text-xs md:text-[13px] text-muted-foreground">{picked.time}</p>
          </div>
          <Link
            href={`/calendar/${picked.date}?event=${data.ids[event!]}`}
            className="shrink-0 h-8 px-3 flex items-center rounded-lg border border-ring/60 text-xs md:text-[13px] font-medium hover:bg-muted transition"
          >
            Open in calendar
          </Link>
        </div>
      )}

      {parts.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-5">
          {parts.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => onPart(part === p ? null : p)}
              aria-pressed={part === p}
              className={`h-7 px-2.5 rounded-lg border text-xs font-medium transition cursor-pointer ${
                part === p
                  ? 'bg-primary/15 border-primary text-foreground'
                  : 'bg-card border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      )}

      {bulkTarget && editing && (
        <div className="mb-5">
          <BulkEdit target={bulkTarget} tags={tags} onApplied={onBulkApplied} onClose={() => setEditing(false)} />
        </div>
      )}

      {stats && totals && facts ? (
        <>
          <dl className="flex justify-between gap-3 pb-4.5">
            {totals.map(([value, label]) => (
              <div key={label} className="flex flex-col-reverse">
                <dt className="mt-0.5 text-xs md:text-[13px] text-muted-foreground">{label}</dt>
                <dd className="text-[15px] md:text-[17px] font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <Block title="Hours per month">
            <MonthlyBars monthly={stats.monthly} color={color} />
          </Block>
          {events.length > 0 && (
            <Block title={eventsTitle}>
              <div className="-my-1.5">
                <EventRows rows={events} />
              </div>
            </Block>
          )}
          <Block title="By weekday" aside={stats.typicalStartMin === null ? null : `Usually starts ${clockLabel(stats.typicalStartMin)}`}>
            <WeekdayBars minutes={stats.weekdayMin} weekStart={weekStart} color={color} />
          </Block>
          <dl className="border-t border-border pt-2.5">
            {facts.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 py-1.5 text-xs md:text-[13px]">
                <dt className="min-w-0 truncate text-muted-foreground">{label}</dt>
                <dd className="shrink-0 font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="text-[13px] md:text-sm text-muted-foreground">Nothing in this range</p>
      )}
    </div>
  );
}
