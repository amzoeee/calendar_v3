import { button } from '@/app/components/buttonStyles';
import type { Ref } from 'react';
import { Search } from 'lucide-react';
import SegmentedControl from '@/app/components/SegmentedControl';
import type { ImportReview } from '../useImportReview';

/** Title search, select all, and the All / Untagged / Selected switch. */
export default function ReviewFilters({ review, searchRef }: { review: ImportReview; searchRef: Ref<HTMLInputElement> }) {
  const { shown, selected, counts } = review;
  const allShown = shown.length > 0 && shown.every((id) => selected.has(id));
  const selectShown = () => review.select(shown, !allShown);

  return (
    <div className="shrink-0 flex flex-col gap-2.5 px-5 pb-3.5 border-b border-border">
      <div className="flex gap-2">
        <label className="flex-1 min-w-0 h-9 flex items-center gap-2 px-2.5 rounded-lg bg-background border border-border focus-within:ring-1 focus-within:ring-primary">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            ref={searchRef}
            value={review.query}
            onChange={(e) => review.setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || !shown.length) return;
              e.preventDefault();
              review.select(shown, true);
            }}
            placeholder="Search titles"
            aria-label="Search titles"
            className="w-full min-w-0 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
        </label>
        <button
          type="button"
          onClick={selectShown}
          disabled={!shown.length}
          className={button('secondary')}
        >
          {allShown ? 'Select none' : review.query.trim() ? `Select ${shown.length}` : 'Select all'}
        </button>
      </div>
      <SegmentedControl
        label="Show"
        stretch
        value={review.filter}
        onChange={review.setFilter}
        options={[
          { value: 'all', label: `All ${counts.all}` },
          { value: 'untagged', label: `Untagged ${counts.untagged}` },
          { value: 'selected', label: 'Selected' },
        ]}
      />
    </div>
  );
}
