'use client';

import { useRef, useState } from 'react';
import type { SubtagDisplay } from '@/lib/tags';
import SearchBody from './SearchBody';
import SearchDropdown from './SearchDropdown';
import SearchField from './SearchField';
import type { SearchTag } from './types';
import { useSearchBox } from './useSearchBox';
import { useSlashFocus } from './useSlashFocus';

/**
 * Search box for the calendar headers. Text matches titles and notes. Tags with
 * a matching name are listed first; picking one lists its events, and typing
 * then searches within it. Picking an event opens it on its day.
 */
export default function EventSearch({ tags, subtagDisplay }: { tags: SearchTag[]; subtagDisplay: SubtagDisplay }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const box = useSearchBox({
    onSearch: () => setOpen(true),
    onClose: () => {
      setOpen(false);
      box.inputRef.current?.blur();
    },
  });
  useSlashFocus(box.inputRef);
  const shown = open && box.active;

  return (
    // Fills the rest of its row once PageHeader stacks.
    <div ref={anchor} className="@max-4xl/header:flex-1 min-w-0">
      <SearchField
        box={box}
        shown={shown}
        onFocus={() => setOpen(true)}
        className={`h-9 @max-4xl/header:w-full ${box.tag ? 'w-72' : 'w-52'}`}
        hint={
          <kbd className="group-focus-within:hidden shrink-0 rounded border border-border px-1.5 font-sans text-xs text-muted-foreground">
            /
          </kbd>
        }
      />
      {shown && (
        <SearchDropdown anchor={anchor} onClose={() => setOpen(false)} onNearEnd={box.loadMore}>
          <SearchBody box={box} tags={tags} subtagDisplay={subtagDisplay} />
        </SearchDropdown>
      )}
    </div>
  );
}
