import { Inbox } from 'lucide-react';
import PendingReview from '@/app/components/PendingReview';
import ImportActions from '@/app/components/ImportActions';
import DateInput from '@/app/components/DateInput';
import { overridePendingDateAction } from '@/features/import/server/actions';
import { BANNER_OUTLINE } from './bannerButtons';

/** Sits above every page while imported events wait for review. */
export default function PendingBanner({ count, todayStr }: { count: number; todayStr: string }) {
  return (
    <div className="shrink-0 bg-primary/10 border-b border-border px-4 md:px-5 py-2.5 flex flex-col md:flex-row md:items-center gap-3">
      <div className="flex-1 min-w-0 flex items-center gap-3">
        <Inbox className="h-[18px] w-[18px] text-primary shrink-0" aria-hidden="true" />
        <p className="text-sm text-foreground">
          {count} imported event{count === 1 ? ' is' : 's are'} waiting for review.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <PendingReview />
        <form action={overridePendingDateAction} className="flex items-center gap-1.5">
          <DateInput
            name="newDate"
            required
            defaultValue={todayStr}
            aria-label="Day to move them to"
            className="h-8 w-32 bg-card border border-border px-2 rounded-md text-[13px] text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          />
          <button type="submit" className={BANNER_OUTLINE}>
            Move to this day
          </button>
        </form>
        <ImportActions />
      </div>
    </div>
  );
}
