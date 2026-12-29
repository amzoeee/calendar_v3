import { TAG_COLORS, type SampleTag } from './sampleData';
import { HISTORY_DAYS, HISTORY_MONTHS, SAMPLE_HISTORY } from './sampleHistory';

const DAY_WIDTH = 3;
const BAR_WIDTH = 2.6;
const HEIGHT = 300;

const HOUR_MARKS = [
  { hour: 0, label: '12am' },
  { hour: 6, label: '6am' },
  { hour: 12, label: 'noon' },
  { hour: 18, label: '6pm' },
  { hour: 24, label: '12am' },
];

const y = (hour: number) => (hour / 24) * HEIGHT;

/** One path per tag keeps the page to a handful of SVG elements. */
function tagPaths(): [SampleTag, string][] {
  const paths = new Map<SampleTag, string>();
  for (const { day, start, end, tag } of SAMPLE_HISTORY) {
    const bar = `M${day * DAY_WIDTH} ${y(start).toFixed(1)}h${BAR_WIDTH}V${y(end).toFixed(1)}h-${BAR_WIDTH}z`;
    paths.set(tag, (paths.get(tag) ?? '') + bar);
  }
  return [...paths];
}

export default function LifetimePreview() {
  return (
    <div className="grid grid-cols-[34px_minmax(0,1fr)] gap-x-2.5 text-[11px] leading-none text-muted-foreground">
      <div className="relative" style={{ height: HEIGHT }}>
        {HOUR_MARKS.map(({ hour, label }) => (
          <span key={hour} className="absolute right-0 -translate-y-1/2" style={{ top: y(hour) }}>
            {label}
          </span>
        ))}
      </div>
      <svg
        role="img"
        aria-label="Every logged day as a column, colored by tag"
        viewBox={`0 0 ${HISTORY_DAYS * DAY_WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        className="block w-full"
        style={{ height: HEIGHT }}
      >
        {tagPaths().map(([tag, d]) => (
          <path key={tag} d={d} fill={TAG_COLORS[tag]} />
        ))}
      </svg>
      <div className="relative col-start-2 h-[22px]">
        {HISTORY_MONTHS.map(({ label, day }) => (
          <span
            key={label}
            className="absolute top-2.5 -translate-x-1/2"
            style={{ left: `${(day / HISTORY_DAYS) * 100}%` }}
          >
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}
