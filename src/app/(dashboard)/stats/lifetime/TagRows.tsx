import { Eye, EyeOff } from 'lucide-react';
import { hoursLabel } from '@/lib/lifetime';

export interface TagRow {
  /** Index of the tag, -1 for untagged. */
  tag: number;
  name: string;
  color: string;
  min: number;
  nested: boolean;
}

/** Tags with their hours. A row opens the tag's stats; its eye hides it from the chart. */
export default function TagRows({
  rows,
  hidden,
  onOpen,
  onToggle,
}: {
  rows: TagRow[];
  hidden: ReadonlySet<number>;
  onOpen: (tag: number) => void;
  onToggle: (tag: number) => void;
}) {
  const max = Math.max(...rows.map((r) => r.min), 1);
  return (
    <div>
      {rows.map(({ tag, name, color, min, nested }) => {
        const off = hidden.has(tag);
        const Icon = off ? EyeOff : Eye;
        return (
          <div key={tag} className="group flex items-center -mx-2.5 rounded-lg hover:bg-card">
            <button
              type="button"
              onClick={() => onOpen(tag)}
              className={`flex-1 min-w-0 h-9.5 grid grid-cols-[minmax(0,1fr)_2.875rem_3.25rem] items-center gap-3 text-left text-[13px] md:text-sm cursor-pointer ${
                nested ? 'pl-7.5 text-muted-foreground' : 'pl-2.5'
              } ${off ? 'opacity-40' : ''}`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className="shrink-0 h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: color }} />
                <span className="truncate">{name}</span>
              </span>
              <span className="h-1.5 rounded-full bg-card group-hover:bg-secondary overflow-hidden">
                <span className="block h-full rounded-full" style={{ width: `${(min / max) * 100}%`, backgroundColor: color }} />
              </span>
              <span className={`text-right text-xs md:text-[13px] ${nested ? '' : 'font-semibold'}`}>{hoursLabel(min)}</span>
            </button>
            <button
              type="button"
              onClick={() => onToggle(tag)}
              aria-pressed={off}
              aria-label={off ? `Show ${name}` : `Hide ${name}`}
              className={`shrink-0 h-8.5 w-8.5 grid place-items-center text-muted-foreground hover:text-foreground cursor-pointer ${
                off ? '' : 'md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100'
              }`}
            >
              <Icon className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
