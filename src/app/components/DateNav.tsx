import { button, iconButton } from '@/app/components/buttonStyles';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const ARROW = iconButton('md', 'strong');

/** Today, previous and next, for PageHeader. `unit` names what the arrows move by. */
export default function DateNav({ unit, onToday, onPage }: { unit: string; onToday: () => void; onPage: (n: 1 | -1) => void }) {
  return (
    <div className="shrink-0 flex items-center gap-1">
      <button
        type="button"
        onClick={onToday}
        className={`${button('secondary')} mr-1`}
      >
        Today
      </button>
      <button type="button" onClick={() => onPage(-1)} aria-label={`Previous ${unit}`} className={ARROW}>
        <ChevronLeft className="h-5 w-5" />
      </button>
      <button type="button" onClick={() => onPage(1)} aria-label={`Next ${unit}`} className={ARROW}>
        <ChevronRight className="h-5 w-5" />
      </button>
    </div>
  );
}
