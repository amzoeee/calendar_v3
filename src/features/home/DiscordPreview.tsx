import { SAMPLE_LOG, TAG_COLORS } from './sampleData';

export default function DiscordPreview() {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[minmax(0,0.82fr)_minmax(0,1fr)] gap-x-3 md:gap-x-7 text-sm">
      <p className="pb-2.5 text-[13px] text-muted-foreground">In Discord</p>
      <p className="pb-2.5 text-[13px] text-muted-foreground">On your calendar</p>
      <ul className="rounded-xl bg-card py-2">
        {SAMPLE_LOG.map(({ line }) => (
          <li key={line} className="h-11 flex items-center px-3 md:px-[18px] whitespace-nowrap overflow-hidden">
            {line}
          </li>
        ))}
      </ul>
      <ul className="py-2">
        {SAMPLE_LOG.map(({ line, title, time, tag }) => (
          <li key={line} className="h-11 flex items-center gap-2.5 leading-tight">
            <span className="shrink-0 size-2.5 rounded-[3px]" style={{ backgroundColor: TAG_COLORS[tag] }} />
            <span className="flex-1 min-w-0 flex flex-col md:flex-row md:justify-between md:gap-3">
              <span className="truncate">{title}</span>
              <span className="text-[13px] text-muted-foreground whitespace-nowrap">{time}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
