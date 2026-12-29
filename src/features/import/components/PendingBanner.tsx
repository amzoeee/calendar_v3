'use client';

import { useState } from 'react';
import { Inbox } from 'lucide-react';
import DateInput from '@/app/components/DateInput';
import { overridePendingDateAction } from '@/features/import/server/actions';
import { useImportActions } from '../useImportActions';
import { button } from '@/app/components/buttonStyles';
import ReviewButton from './ReviewButton';

/**
 * Sits above every page while imported events wait for review. In a narrow
 * window, moving and discarding are only in the review panel. Phones get
 * PhoneImportBanner.
 */
export default function PendingBanner({ count, todayStr }: { count: number; todayStr: string }) {
  const { approve, discard, busy } = useImportActions();
  const [moving, setMoving] = useState(false);
  const events = `${count} imported event${count === 1 ? '' : 's'}`;

  return (
    <div className="hidden md:block shrink-0 @container bg-primary/10 border-b border-border">
      <div className="h-13 px-5 flex items-center gap-2">
        <Inbox className="h-[18px] w-[18px] mr-1 text-primary shrink-0" aria-hidden="true" />
        <p className="flex-1 min-w-0 truncate text-sm">
          {events}
          <span className="@max-3xl:hidden">{count === 1 ? ' is' : ' are'} waiting for review.</span>
        </p>
        <ReviewButton />
        <button type="button" onClick={approve} disabled={busy} className={button('secondary', 'sm')}>
          Approve all
        </button>
        <div className="@max-3xl:hidden flex items-center gap-2">
          {moving ? (
            <form
              action={async (data) => {
                await overridePendingDateAction(data);
                setMoving(false);
              }}
              className="flex items-center gap-2"
            >
              <DateInput
                name="newDate"
                required
                autoFocus
                defaultValue={todayStr}
                aria-label="Day to move them to"
                className="h-8 w-32 px-2 rounded-lg bg-card border border-border text-[13px] text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
              />
              <button type="submit" className={button('secondary', 'sm')}>
                Move to this day
              </button>
              <button type="button" onClick={() => setMoving(false)} className={button('quiet', 'sm')}>
                Cancel
              </button>
            </form>
          ) : (
            <>
              <button type="button" onClick={() => setMoving(true)} disabled={busy} className={button('secondary', 'sm')}>
                Move to another day
              </button>
              <button type="button" onClick={discard} disabled={busy} className={button('quiet', 'sm')}>
                Discard
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
