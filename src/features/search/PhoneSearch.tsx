'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import Overlay from '@/app/components/Overlay';
import { PHONE_ICON_BUTTON } from '@/app/components/phone/styles';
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

function SearchPopup({ tags, subtagDisplay, onClose }: Props & { onClose: () => void }) {
  const box = useSearchBox({ onClose });
  return (
    <Overlay
      variant="none"
      onClose={onClose}
      aria-label="Search events"
      layerClassName="items-start"
      // Short enough that the results end above the keyboard.
      className="relative mt-2 mx-2 w-full max-h-[54dvh] flex flex-col rounded-xl bg-secondary border border-border shadow-2xl overflow-hidden"
    >
      <SearchField box={box} shown={box.active} autoFocus className="shrink-0 h-11 m-2" />
      {box.active && (
        <div
          onScroll={(e) => nearEnd(e.currentTarget) && box.loadMore()}
          className="min-h-0 overflow-y-auto overscroll-contain px-2 pb-2"
        >
          <SearchBody box={box} tags={tags} subtagDisplay={subtagDisplay} />
        </div>
      )}
    </Overlay>
  );
}

/** Event search on phones: an icon that opens it in a popup. */
export default function PhoneSearch(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Search events" className={PHONE_ICON_BUTTON}>
        <Search className="h-5 w-5" />
      </button>
      {open && <SearchPopup {...props} onClose={() => setOpen(false)} />}
    </>
  );
}
