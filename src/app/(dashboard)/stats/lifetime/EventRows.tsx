import { ChevronRight } from 'lucide-react';
import { hoursLabel } from '@/lib/lifetime';

export interface EventRow {
  key: string | number;
  name: string;
  min: number;
  /** Left out where every row would have the same one. */
  color?: string;
  onOpen: () => void;
}

/** Events by name with their hours, each opening its own stats. */
export default function EventRows({ rows }: { rows: EventRow[] }) {
  return (
    <div>
      {rows.map((r) => (
        <button
          key={r.key}
          type="button"
          onClick={r.onOpen}
          className="w-[calc(100%+1.25rem)] -mx-2.5 px-2.5 h-9 flex items-center gap-2.5 rounded-lg text-left text-[13px] md:text-sm hover:bg-card cursor-pointer"
        >
          {r.color && <span className="shrink-0 h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: r.color }} />}
          <span className="flex-1 min-w-0 truncate">{r.name}</span>
          <span className="shrink-0 text-[13px] text-muted-foreground">{hoursLabel(r.min)}</span>
          {!r.color && <ChevronRight className="shrink-0 h-3.5 w-3.5 text-muted-foreground" />}
        </button>
      ))}
    </div>
  );
}
