import { ChevronLeft, ChevronRight } from 'lucide-react';

const ARROW = 'p-2 rounded-lg hover:bg-secondary text-foreground transition cursor-pointer';

/** Today, previous and next, for PageHeader. `unit` names what the arrows move by. */
export default function DateNav({ unit, onToday, onPage }: { unit: string; onToday: () => void; onPage: (n: 1 | -1) => void }) {
  return (
    <div className="shrink-0 flex items-center gap-1">
      <button
        type="button"
        onClick={onToday}
        className="h-9 px-3 mr-1 rounded-lg bg-card border border-border text-sm font-medium hover:bg-secondary transition cursor-pointer"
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
