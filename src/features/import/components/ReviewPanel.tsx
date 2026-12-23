'use client';

import { useRef } from 'react';
import { X } from 'lucide-react';
import Overlay from '@/app/components/Overlay';
import { useImportReview } from '../useImportReview';
import ReviewFilters from './ReviewFilters';
import ReviewFooter from './ReviewFooter';
import ReviewList from './ReviewList';
import ReviewSelection from './ReviewSelection';

/** Checks and tags staged events beside the calendar, which stays in view on wide screens. */
export default function ReviewPanel({ onClose }: { onClose: () => void }) {
  const review = useImportReview();
  const searchRef = useRef<HTMLInputElement>(null);

  return (
    <Overlay
      variant="none"
      onClose={onClose}
      zIndex={90}
      layerClassName="md:justify-end"
      backdropClassName="bg-black/50 md:bg-transparent"
      // Search is skipped on touch, where focusing opens the keyboard over the list.
      initialFocus={() => (window.matchMedia('(pointer: fine)').matches ? searchRef.current : null)}
      aria-label="Review import"
      className="relative mt-12 md:mt-0 w-full md:w-[460px] min-h-0 flex flex-col bg-card border-t md:border-t-0 md:border-l border-border rounded-t-2xl md:rounded-none shadow-[-16px_0_40px_rgba(0,0,0,0.4)]"
    >
      <div className="shrink-0 h-16 flex items-center justify-between pl-5 pr-3.5">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">Review import</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
        >
          <X className="h-[18px] w-[18px]" />
        </button>
      </div>
      <ReviewFilters review={review} searchRef={searchRef} />
      <ReviewList review={review} />
      <ReviewSelection review={review} />
      <ReviewFooter review={review} onDone={onClose} />
    </Overlay>
  );
}
