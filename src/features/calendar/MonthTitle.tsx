'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import CalendarMonth from '@/app/components/CalendarMonth';
import Overlay from '@/app/components/Overlay';
import { usePhoneShell } from '@/app/components/phone/PhoneShell';
import { PHONE_TITLE } from '@/app/components/phone/styles';

/** The month on screen; tapping it opens a calendar to jump to another day. */
export default function MonthTitle({
  date,
  today,
  narrow,
  onPick,
}: {
  /** A day in the month to name. */
  date: string;
  today: string;
  /** Short month names on more screens, for when the header is full. */
  narrow: boolean;
  onPick: (day: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { weekStart } = usePhoneShell();
  const day = new Date(`${date}T00:00:00`);
  const short = day.toLocaleDateString('en-US', { month: 'short' });
  const otherYear = date.slice(0, 4) !== today.slice(0, 4);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label="Pick a date"
        className={`min-w-0 h-10 flex items-center gap-0.5 px-2 rounded-lg active:bg-secondary cursor-pointer ${PHONE_TITLE}`}
      >
        <h1 className="truncate">
          {otherYear ? (
            `${short} ${day.getFullYear()}`
          ) : (
            <>
              <span className={narrow ? 'min-[390px]:hidden' : 'min-[375px]:hidden'}>{short}</span>
              <span className={narrow ? 'max-[389px]:hidden' : 'max-[374px]:hidden'}>
                {day.toLocaleDateString('en-US', { month: 'long' })}
              </span>
            </>
          )}
        </h1>
        <ChevronDown className="h-4 w-4 shrink-0" />
      </button>
      {open && (
        <Overlay
          variant="none"
          onClose={() => setOpen(false)}
          aria-label="Pick a date"
          layerClassName="items-start"
          className="relative mt-13 mx-2 w-full max-w-sm p-4 rounded-xl bg-popover border border-border shadow-2xl"
        >
          <CalendarMonth
            size="lg"
            selected={date}
            weekStart={weekStart}
            onSelect={(d) => {
              setOpen(false);
              onPick(d);
            }}
          />
        </Overlay>
      )}
    </>
  );
}
