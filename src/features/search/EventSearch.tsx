'use client';

import React, { useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { eventTagColor, type SubtagDisplay } from '@/lib/tags';
import { formatDateInputValue } from '@/lib/timezone';
import { track } from '@/lib/track';
import SearchDropdown from './SearchDropdown';
import SearchResults, { rowId } from './SearchResults';
import { resultSections, type ResultRow } from './resultRows';
import type { TagMatch } from './types';
import { useEventSearch } from './useEventSearch';
import { useSlashFocus } from './useSlashFocus';

interface Tag {
  id: number;
  name: string;
  color: string;
  parentId: number | null;
}

const NO_TAG_COLOR = '#6b7280';

/**
 * Search box for the calendar headers. Text matches titles and notes. Tags with
 * a matching name are listed first; picking one lists its events, and typing
 * then searches within it. Picking an event opens it on its day.
 */
export default function EventSearch({ tags, subtagDisplay }: { tags: Tag[]; subtagDisplay: SubtagDisplay }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState<TagMatch | null>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const { text, active, results, loadingMore, loadMore, reset } = useEventSearch(query, tag?.name ?? null);
  useSlashFocus(input);

  const sections = results ? resultSections(results) : [];
  const rows = sections.flatMap((s) => s.rows);
  const shown = open && active;

  const search = (nextQuery: string, nextTag: TagMatch | null) => {
    setQuery(nextQuery);
    setTag(nextTag);
    setAt(0);
    setOpen(true);
    if (!nextQuery.trim() && !nextTag) reset();
  };

  const close = () => {
    setOpen(false);
    input.current?.blur();
  };

  const pick = (row: ResultRow) => {
    if (row.kind === 'tag') {
      search('', row.tag);
      return;
    }
    track('nav.search');
    search('', null);
    close();
    router.push(`/calendar/${formatDateInputValue(row.start)}?event=${row.event.id}`);
  };

  const moveTo = (row: number) => {
    setAt(row);
    document.getElementById(rowId(listId, row))?.scrollIntoView({ block: 'nearest' });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      close();
    } else if (e.key === 'Backspace' && !query && tag) {
      search('', null);
    } else if (shown && rows.length) {
      if (e.key === 'ArrowDown') moveTo(Math.min(at + 1, rows.length - 1));
      else if (e.key === 'ArrowUp') moveTo(Math.max(at - 1, 0));
      else if (e.key === 'Enter') pick(rows[at]);
      else return;
      e.preventDefault();
    }
  };

  return (
    <div ref={box}>
      <div
        className={`group flex items-center gap-2 h-9 px-2.5 bg-card border border-border rounded-lg focus-within:ring-1 focus-within:ring-primary ${
          tag ? 'w-44 sm:w-56 md:w-72' : 'w-36 sm:w-44 md:w-52'
        }`}
      >
        <Search className="h-4 w-4 text-muted-foreground shrink-0" />
        {tag && (
          <span className="flex items-center gap-1.5 min-w-0 max-w-[60%] shrink-0 h-6 px-2 rounded-md bg-secondary text-[13px] font-medium text-foreground">
            <span className="shrink-0 w-2.5 h-2.5 rounded-[3px]" style={{ backgroundColor: tag.color }} />
            <span className="truncate">{tag.name}</span>
          </span>
        )}
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-expanded={shown}
          aria-controls={shown ? listId : undefined}
          aria-activedescendant={shown && rows.length ? rowId(listId, at) : undefined}
          value={query}
          onChange={(e) => search(e.target.value, tag)}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder={tag ? 'Search' : 'Search events'}
          aria-label="Search events"
          autoComplete="off"
          className="w-full min-w-0 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
        {active ? (
          <button
            type="button"
            onClick={() => {
              search('', null);
              input.current?.focus();
            }}
            aria-label="Clear search"
            className="text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <kbd className="hidden md:block group-focus-within:hidden shrink-0 rounded border border-border px-1.5 font-sans text-xs text-muted-foreground">
            /
          </kbd>
        )}
      </div>

      {shown && (
        <SearchDropdown anchor={box} onClose={() => setOpen(false)} onNearEnd={loadMore}>
          {rows.length > 0 ? (
            <SearchResults
              id={listId}
              sections={sections}
              text={text}
              at={at}
              onHover={setAt}
              onPick={pick}
              colorOf={(name) => eventTagColor(tags, name, subtagDisplay) ?? NO_TAG_COLOR}
            />
          ) : (
            <p className="px-2.5 pt-4 pb-2 text-sm text-muted-foreground">
              {!results ? 'Searching…' : results.failed ? 'Search failed. Try again.' : 'No events found'}
            </p>
          )}
          {loadingMore && <p className="px-2.5 py-2 text-[13px] text-muted-foreground">Loading more…</p>}
        </SearchDropdown>
      )}
    </div>
  );
}
