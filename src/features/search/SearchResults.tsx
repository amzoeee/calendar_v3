import Highlight from '@/app/components/Highlight';
import { findMatch, findSnippet } from '@/lib/textMatch';
import { formatClockRange, pacificDbStringToDate } from '@/lib/timezone';
import type { ResultRow, ResultSection } from './resultRows';

interface Props {
  id: string;
  sections: ResultSection[];
  /** The text searched for, highlighted where it matched. */
  text: string;
  at: number;
  onHover: (row: number) => void;
  onPick: (row: ResultRow) => void;
  colorOf: (tag: string | null) => string;
}

export const rowId = (listId: string, row: number) => `${listId}-${row}`;

const DOT = 'shrink-0 w-2.5 h-2.5 rounded-[3px]';

function MaybeHighlight({ text, query }: { text: string; query: string }) {
  const match = findMatch(text, query);
  return match ? <Highlight match={match} /> : <>{text}</>;
}

function RowBody({ row, text, colorOf }: { row: ResultRow; text: string; colorOf: Props['colorOf'] }) {
  if (row.kind === 'tag') {
    const { name, color, count } = row.tag;
    return (
      <span className="flex items-center gap-2.5">
        <span className={DOT} style={{ backgroundColor: color }} />
        <span className="flex-1 min-w-0 truncate text-sm font-medium">
          <MaybeHighlight text={name} query={text} />
        </span>
        <span className="shrink-0 text-[13px] text-muted-foreground">
          {count.toLocaleString()} event{count === 1 ? '' : 's'}
        </span>
      </span>
    );
  }

  const { event, start } = row;
  // Says why an event matched when its title doesn't.
  const note = findMatch(event.title, text) ? null : findSnippet(event.description ?? '', text);
  return (
    <span className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] gap-x-3 items-baseline">
      <span className="text-[13px] text-muted-foreground whitespace-nowrap">
        {start.toLocaleDateString('en-US', { weekday: 'short' })} {start.getDate()}
      </span>
      <span className="min-w-0 flex items-baseline gap-2.5 text-sm font-medium">
        <span className={DOT} style={{ backgroundColor: colorOf(event.tag) }} />
        <span className="truncate">
          <MaybeHighlight text={event.title} query={text} />
        </span>
      </span>
      <span className="text-[13px] text-muted-foreground whitespace-nowrap">
        {formatClockRange(start, pacificDbStringToDate(event.endDatetime))}
      </span>
      {note && (
        <span className="col-start-2 col-span-2 mt-0.5 ml-5 text-[13px] text-muted-foreground truncate">
          <Highlight match={note} />
        </span>
      )}
    </span>
  );
}

export default function SearchResults({ id, sections, text, at, onHover, onPick, colorOf }: Props) {
  return (
    <div id={id} role="listbox" aria-label="Search results">
      {sections.map((s) => (
        <div key={s.label} role="group" aria-label={s.label}>
          <div className="sticky top-0 z-[1] bg-(--results-bg,var(--secondary)) px-2.5 pt-3.5 pb-1.5 text-[13px] font-semibold text-muted-foreground">
            {s.label}
          </div>
          {s.rows.map((row, i) => {
            const n = s.from + i;
            return (
              <button
                key={n}
                id={rowId(id, n)}
                type="button"
                role="option"
                aria-selected={n === at}
                tabIndex={-1}
                // Keeps the cursor in the search box.
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => n !== at && onHover(n)}
                onClick={() => onPick(row)}
                className={`block w-full scroll-mt-10 min-h-11 md:min-h-0 px-2.5 py-2 rounded-lg text-left text-foreground cursor-pointer ${
                  n === at ? 'bg-primary/15' : ''
                }`}
              >
                <RowBody row={row} text={text} colorOf={colorOf} />
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
