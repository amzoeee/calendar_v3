'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import Overlay from '@/app/components/Overlay';
import { PHONE_ICON_BUTTON } from '@/app/components/phone/phoneIconButton';
import type { SubtagDisplay } from '@/lib/tags';
import SearchBody from './SearchBody';
import SearchField from './SearchField';
import { nearEnd } from './nearEnd';
import type { SearchTag } from './types';
import { useSearchBox } from './useSearchBox';

interface Props {
  tags: SearchTag[];
  subtagDisplay: SubtagDisplay;
}

function SearchScreen({ tags, subtagDisplay, onClose }: Props & { onClose: () => void }) {
  const box = useSearchBox({ onClose });
  return (
    <Overlay
      variant="none"
      onClose={onClose}
      aria-label="Search events"
      className="relative w-full flex flex-col bg-background [--results-bg:var(--background)]"
    >
      <div className="shrink-0 h-14 flex items-center gap-1 pl-4 pr-1.5">
        <SearchField box={box} shown={box.active} autoFocus className="flex-1 min-w-0 h-10" />
        <button type="button" onClick={onClose} className="shrink-0 h-10 px-2.5 text-[13px] font-medium cursor-pointer">
          Cancel
        </button>
      </div>
      <div
        onScroll={(e) => nearEnd(e.currentTarget) && box.loadMore()}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-1.5 pb-6"
      >
        {box.active && <SearchBody box={box} tags={tags} subtagDisplay={subtagDisplay} />}
      </div>
    </Overlay>
  );
}

/** Event search on phones: an icon that opens it full screen. */
export default function PhoneSearch(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Search events" className={PHONE_ICON_BUTTON}>
        <Search className="h-5 w-5" />
      </button>
      {open && <SearchScreen {...props} onClose={() => setOpen(false)} />}
    </>
  );
}
