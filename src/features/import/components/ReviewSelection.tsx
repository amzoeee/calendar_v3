import Select from '@/app/components/Select';
import { scopeAllows } from '@/lib/tags';
import type { ImportReview } from '../useImportReview';
import { BANNER_GHOST } from './bannerButtons';

// Tag names can't be blank, so these can't clash with one.
const UNSET = '';
const NO_TAG = ' ';
const BAR = 'shrink-0 min-h-14 flex items-center gap-2.5 px-5 py-2.5 border-t border-border bg-secondary text-[13px]';

/** Tags the selected events, then says what changed and offers Undo. */
export default function ReviewSelection({ review }: { review: ImportReview }) {
  const { selected, notice, busy } = review;

  if (selected.size > 0) {
    return (
      <div className={BAR}>
        <span className="font-semibold text-foreground whitespace-nowrap">{selected.size} selected</span>
        <button type="button" onClick={review.clear} className={BANNER_GHOST}>
          Clear
        </button>
        <div className="flex-1 min-w-0">
          <Select
            value={UNSET}
            placeholder="Set tag"
            aria-label="Set tag"
            disabled={busy}
            onChange={(tag) => review.applyTag(tag === NO_TAG ? null : tag)}
            options={[
              { value: NO_TAG, label: 'No tag' },
              ...review.tags
                .filter((t) => !t.isArchived && scopeAllows(t.scope, 'event'))
                .map((t) => ({ value: t.name, label: t.name })),
            ]}
            className="w-full h-9 px-3 rounded-lg bg-card border border-border font-medium text-foreground cursor-pointer focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50"
          />
        </div>
      </div>
    );
  }

  if (!notice) return null;
  const { text, previous } = notice;
  return (
    <div role="status" className={BAR}>
      <span className="flex-1 text-foreground">{text}</span>
      {previous && previous.length > 0 && (
        <button
          type="button"
          onClick={() => review.undoTag(previous)}
          disabled={busy}
          className="h-8 px-2 font-medium text-primary hover:underline cursor-pointer disabled:opacity-50"
        >
          Undo
        </button>
      )}
    </div>
  );
}
