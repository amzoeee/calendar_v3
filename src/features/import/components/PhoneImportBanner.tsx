'use client';

import { Inbox } from 'lucide-react';
import { usePhoneShell } from '@/app/components/phone/PhoneShell';
import ReviewButton from './ReviewButton';

/** PendingBanner on one line, for the phone calendar. Everything else is in the review panel. */
export default function PhoneImportBanner() {
  const { pendingCount: count } = usePhoneShell();
  if (count === 0) return null;
  return (
    <div role="status" className="md:hidden h-11 flex items-center gap-2.5 pl-4 pr-3 bg-primary/10 border-b border-border">
      <Inbox className="h-[18px] w-[18px] shrink-0 text-primary" aria-hidden="true" />
      <span className="flex-1 min-w-0 truncate text-[13px]">
        {count} imported event{count === 1 ? '' : 's'}
      </span>
      <ReviewButton />
    </div>
  );
}
