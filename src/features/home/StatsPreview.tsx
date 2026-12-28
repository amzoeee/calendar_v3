import { hoursLabel } from '@/lib/lifetime';
import { SAMPLE_WEEK, TAG_COLORS, type SampleTag } from './sampleData';

const TAGS_SHOWN = 6;

const percentOfDay = (hours: number) => `${(hours / 24) * 100}%`;
const label = (hours: number) => hoursLabel(hours * 60);

function hoursByTag(): [SampleTag, number][] {
  const totals = new Map<SampleTag, number>();
  for (const { start, end, tag } of SAMPLE_WEEK.flatMap((day) => day.events)) {
    totals.set(tag, (totals.get(tag) ?? 0) + end - start);
  }
  return [...totals].sort((a, b) => b[1] - a[1]).slice(0, TAGS_SHOWN);
}

export default function StatsPreview() {
  const tags = hoursByTag();
  const most = tags[0][1];
  return (
    <div className="text-[13px] leading-tight">
      <ul className="flex flex-col gap-2" aria-label="Hours logged each day">
        {SAMPLE_WEEK.map((day) => (
          <li key={day.weekday} className="grid grid-cols-[34px_minmax(0,1fr)_44px] items-center gap-2.5">
            <span className="text-muted-foreground">{day.weekday}</span>
            <span className="relative h-7 rounded-md bg-card overflow-hidden">
              {day.events.map(({ start, end, tag }) => (
                <span
                  key={start}
                  className="absolute inset-y-0 border-r border-background"
                  style={{ left: percentOfDay(start), width: percentOfDay(end - start), backgroundColor: TAG_COLORS[tag] }}
                />
              ))}
            </span>
            <span className="text-right font-semibold">
              {label(day.events.reduce((sum, e) => sum + e.end - e.start, 0))}
            </span>
          </li>
        ))}
      </ul>
      <ul
        className="mt-[22px] grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-x-10"
        aria-label="Hours by tag"
      >
        {tags.map(([tag, hours]) => (
          <li key={tag} className="h-9 grid grid-cols-[96px_minmax(0,1fr)_44px] items-center gap-3">
            <span className="flex items-center gap-[9px] whitespace-nowrap">
              <span className="size-2.5 rounded-[3px]" style={{ backgroundColor: TAG_COLORS[tag] }} />
              {tag}
            </span>
            <span className="h-1.5 rounded-full bg-card overflow-hidden">
              <span
                className="block h-full rounded-full"
                style={{ width: `${(hours / most) * 100}%`, backgroundColor: TAG_COLORS[tag] }}
              />
            </span>
            <span className="text-right font-semibold">{label(hours)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
