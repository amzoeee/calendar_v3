'use client';

import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { formatDateInputValue } from '@/lib/timezone';
import { track } from '@/lib/track';
import { rowId } from './SearchResults';
import { resultSections, type ResultRow } from './resultRows';
import type { TagMatch } from './types';
import { useEventSearch } from './useEventSearch';

/**
 * State and keyboard control for an event search box. Picking a tag searches
 * within it; picking an event opens it on its day. `onClose` runs on Escape
 * and once an event is picked, `onSearch` whenever the search changes.
 */
export function useSearchBox({ onClose, onSearch }: { onClose: () => void; onSearch?: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState<TagMatch | null>(null);
  const [at, setAt] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const { text, active, results, loadingMore, loadMore, reset } = useEventSearch(query, tag?.name ?? null);

  const sections = results ? resultSections(results) : [];
  const rows = sections.flatMap((s) => s.rows);

  const search = (nextQuery: string, nextTag: TagMatch | null = tag) => {
    setQuery(nextQuery);
    setTag(nextTag);
    setAt(0);
    onSearch?.();
    if (!nextQuery.trim() && !nextTag) reset();
  };

  const clear = () => {
    search('', null);
    inputRef.current?.focus();
  };

  const pick = (row: ResultRow) => {
    if (row.kind === 'tag') {
      search('', row.tag);
      return;
    }
    track('nav.search');
    search('', null);
    onClose();
    router.push(`/calendar/${formatDateInputValue(row.start)}?event=${row.event.id}`);
  };

  const moveTo = (row: number) => {
    setAt(row);
    document.getElementById(rowId(listId, row))?.scrollIntoView({ block: 'nearest' });
  };

  /** `shown` is whether the results are on screen for the keys to move through. */
  const onKeyDown = (e: KeyboardEvent, shown: boolean) => {
    if (e.key === 'Escape') {
      onClose();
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

  return { query, tag, text, active, results, sections, rows, at, setAt, listId, inputRef, search, clear, pick, onKeyDown, loadingMore, loadMore };
}

export type SearchBox = ReturnType<typeof useSearchBox>;
