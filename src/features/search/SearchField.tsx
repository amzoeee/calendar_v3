import { BARE_ICON } from '@/app/components/buttonStyles';
import type { ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { rowId } from './SearchResults';
import type { SearchBox } from './useSearchBox';

/** The search input, with the picked tag inside it. `hint` shows while it's empty. */
export default function SearchField({
  box,
  shown,
  onFocus,
  autoFocus,
  hint,
  className,
}: {
  box: SearchBox;
  /** Whether the results are on screen. */
  shown: boolean;
  onFocus?: () => void;
  autoFocus?: boolean;
  hint?: ReactNode;
  className: string;
}) {
  const { query, tag, active, rows, at, listId, inputRef } = box;
  return (
    <div
      className={`group flex items-center gap-2 px-2.5 bg-card border border-border rounded-lg focus-within:ring-1 focus-within:ring-primary ${className}`}
    >
      <Search className="h-4 w-4 text-muted-foreground shrink-0" />
      {tag && (
        <span className="flex items-center gap-1.5 min-w-0 max-w-[60%] shrink-0 h-6 px-2 rounded-md bg-secondary text-[13px] font-medium text-foreground">
          <span className="shrink-0 w-2.5 h-2.5 rounded-[3px]" style={{ backgroundColor: tag.color }} />
          <span className="truncate">{tag.name}</span>
        </span>
      )}
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-activedescendant={shown && rows.length ? rowId(listId, at) : undefined}
        value={query}
        onChange={(e) => box.search(e.target.value)}
        onFocus={onFocus}
        onKeyDown={(e) => box.onKeyDown(e, shown)}
        autoFocus={autoFocus}
        placeholder={tag ? 'Search' : 'Search events'}
        aria-label="Search events"
        autoComplete="off"
        className="w-full min-w-0 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
      />
      {active ? (
        <button
          type="button"
          onClick={box.clear}
          aria-label="Clear search"
          className={BARE_ICON}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : (
        hint
      )}
    </div>
  );
}
