'use client';

import { useToday } from '@/app/components/phone/PhoneShell';
import { shiftDateStr } from '@/lib/timezone';
import { useSwipeNavigation } from '@/lib/useSwipeNavigation';

const at = (day: string) => new Date(`${day}T00:00:00`);

/** The seven days of a week. Tapping one picks it; swiping changes the week. */
export default function WeekStrip({
  first,
  selected,
  onPick,
  onTurn,
  gutter = false,
}: {
  /** The week's first day. */
  first: string;
  selected: string | null;
  onPick: (day: string) => void;
  onTurn: (weeks: 1 | -1) => void;
  /** Lines the days up with the week grid's columns. */
  gutter?: boolean;
}) {
  const today = useToday();
  const ref = useSwipeNavigation<HTMLDivElement>({ onSwipeLeft: () => onTurn(1), onSwipeRight: () => onTurn(-1) });

  return (
    <div ref={ref} data-swipe-area className={`flex touch-pan-y pb-2 select-none ${gutter ? 'pl-9' : 'px-2'}`}>
      {Array.from({ length: 7 }, (_, i) => shiftDateStr(first, i)).map((day) => {
        const isToday = day === today;
        const isSelected = day === selected;
        return (
          <button
            key={day}
            type="button"
            onClick={() => onPick(day)}
            aria-label={at(day).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
            aria-pressed={isSelected}
            aria-current={isToday ? 'date' : undefined}
            className="flex-1 min-w-0 flex flex-col items-center gap-0.5 cursor-pointer"
          >
            <span className={`text-[11px] ${isToday || isSelected ? 'text-foreground' : 'text-muted-foreground'}`}>
              {at(day).toLocaleDateString('en-US', { weekday: 'narrow' })}
            </span>
            <span
              className={`h-7.5 w-7.5 rounded-full grid place-items-center text-sm font-semibold ${
                isToday ? 'bg-primary text-primary-foreground' : isSelected ? 'bg-muted' : ''
              } ${isToday && isSelected ? 'ring-[1.5px] ring-ring ring-offset-2 ring-offset-background' : ''}`}
            >
              {at(day).getDate()}
            </span>
          </button>
        );
      })}
    </div>
  );
}
