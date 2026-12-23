import { useState } from 'react';
import DateInput from '@/app/components/DateInput';
import { useImportActions } from '../useImportActions';
import type { ImportReview } from '../useImportReview';
import { BANNER_GHOST, BANNER_OUTLINE, BANNER_PRIMARY } from './bannerButtons';

const FOOTER = 'shrink-0 flex items-center gap-2 px-5 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] border-t border-border';

/** What happens to the whole import: discard it, move it to another day, or approve it. */
export default function ReviewFooter({ review, onDone }: { review: ImportReview; onDone: () => void }) {
  const actions = useImportActions();
  const busy = actions.busy || review.busy;
  const [moving, setMoving] = useState(false);
  const [date, setDate] = useState('');

  if (moving) {
    return (
      <form
        className={FOOTER}
        onSubmit={async (e) => {
          e.preventDefault();
          await review.moveTo(date);
          setMoving(false);
        }}
      >
        <button type="button" onClick={() => setMoving(false)} className={`${BANNER_GHOST} -ml-3`}>
          Cancel
        </button>
        <span className="flex-1" />
        <DateInput
          value={date}
          onChange={setDate}
          autoFocus
          aria-label="Day to move them to"
          className="h-8 w-32 px-2 rounded-md bg-background border border-border text-[13px] text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
        />
        <button type="submit" disabled={busy || !date} className={BANNER_PRIMARY}>
          Move to this day
        </button>
      </form>
    );
  }

  const finish = (action: () => void) => () => {
    action();
    onDone();
  };

  return (
    <div className={FOOTER}>
      <button type="button" onClick={finish(actions.discard)} disabled={busy} className={`${BANNER_GHOST} -ml-3`}>
        Discard
      </button>
      <span className="flex-1" />
      <button
        type="button"
        onClick={() => {
          setDate(review.days[0]?.key ?? '');
          setMoving(true);
        }}
        disabled={busy}
        className={BANNER_OUTLINE}
      >
        Move to another day
      </button>
      <button type="button" onClick={finish(actions.approve)} disabled={busy} className={BANNER_PRIMARY}>
        Approve all
      </button>
    </div>
  );
}
