'use client';

import type { ReactNode } from 'react';
import PhoneHeader from '@/app/components/phone/PhoneHeader';
import { useToday } from '@/app/components/phone/PhoneShell';
import PhoneTodayButton from '@/app/components/phone/PhoneTodayButton';
import PhoneImportBanner from '@/features/import/components/PhoneImportBanner';
import { shiftDateStr } from '@/lib/timezone';
import MonthTitle from './MonthTitle';
import PhoneViewSwitch from './PhoneViewSwitch';
import WeekStrip from './WeekStrip';
import type { PhoneView } from './phoneView';

/** Everything above the day, list or week on phones. */
export default function PhoneCalendarHeader({
  view,
  week,
  selected,
  search,
  onView,
  onPick,
  onPickInStrip,
  onTurn,
}: {
  view: PhoneView;
  /** First day of the week on screen. */
  week: string;
  /** The day on screen, when there is one. */
  selected: string | null;
  search: ReactNode;
  onView: (view: PhoneView) => void;
  /** From the date picker or the Today button. */
  onPick: (day: string) => void;
  onPickInStrip: (day: string) => void;
  onTurn: (weeks: 1 | -1) => void;
}) {
  const today = useToday();
  const onToday = view === 'day' ? selected === today : week <= today && today < shiftDateStr(week, 7);

  return (
    <div className="md:hidden shrink-0">
      <PhoneHeader
        title={
          <MonthTitle
            // A week belongs to the month its middle day is in.
            date={view === 'day' && selected ? selected : shiftDateStr(week, 3)}
            today={today}
            narrow={!onToday}
            onPick={onPick}
          />
        }
      >
        {!onToday && <PhoneTodayButton today={today} onClick={() => onPick(today)} />}
        <PhoneViewSwitch view={view} onChange={onView} />
        {search}
      </PhoneHeader>
      <div className="border-b border-border">
        <WeekStrip first={week} selected={view === 'week' ? null : selected} onPick={onPickInStrip} onTurn={onTurn} gutter={view === 'week'} />
      </div>
      <PhoneImportBanner />
    </div>
  );
}
