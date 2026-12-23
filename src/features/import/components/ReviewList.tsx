import { Check } from 'lucide-react';
import type { ReviewDay, ReviewRow } from '../reviewRows';
import type { ImportReview } from '../useImportReview';

function Box({ on }: { on: boolean }) {
  return (
    <span
      className={`shrink-0 w-4 h-4 rounded grid place-items-center border-[1.5px] ${
        on ? 'bg-primary border-primary text-primary-foreground' : 'border-muted-foreground/50'
      }`}
    >
      {on && <Check className="h-3 w-3" strokeWidth={3.5} />}
    </span>
  );
}

function Row({ row, on, color, onToggle }: { row: ReviewRow; on: boolean; color?: string; onToggle: (range: boolean) => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={(e) => onToggle(e.shiftKey)}
      className={`w-full min-h-13.5 md:min-h-10 flex items-center gap-3 px-5 text-left text-foreground select-none cursor-pointer ${
        on ? 'bg-primary/10' : 'hover:bg-secondary/60'
      }`}
    >
      <Box on={on} />
      <span className="hidden md:block shrink-0 w-[6.5rem] text-[13px] text-muted-foreground whitespace-nowrap">{row.time}</span>
      <span className="flex-1 min-w-0 text-[13px] md:text-sm">
        <span className="block truncate">{row.title}</span>
        <span className="md:hidden block mt-0.5 text-xs text-muted-foreground">{row.time}</span>
      </span>
      <span className="shrink-0 max-w-[45%] md:max-w-[35%] flex items-center gap-1.5 text-xs md:text-[13px] text-muted-foreground">
        <span
          className="shrink-0 w-2.5 h-2.5 rounded-[3px] border-[1.5px] border-muted-foreground/50"
          style={color ? { backgroundColor: color, borderColor: color } : undefined}
        />
        <span className="truncate">{row.tag ?? 'No tag'}</span>
      </span>
    </button>
  );
}

function Day({ day, review }: { day: ReviewDay; review: ImportReview }) {
  const ids = day.rows.map((r) => r.id);
  const all = ids.every((id) => review.selected.has(id));
  return (
    <div>
      <button
        type="button"
        role="checkbox"
        aria-checked={all}
        onClick={() => review.select(ids, !all)}
        className="w-full h-11 pt-1.5 px-5 flex items-center gap-3 text-left text-sm font-semibold text-foreground cursor-pointer"
      >
        <Box on={all} />
        {day.label}
      </button>
      {day.rows.map((row) => (
        <Row
          key={row.id}
          row={row}
          on={review.selected.has(row.id)}
          color={review.tags.find((t) => t.name === row.tag)?.color}
          onToggle={(range) => review.toggle(row.id, range)}
        />
      ))}
    </div>
  );
}

function emptyText({ loading, query, filter }: ImportReview) {
  if (loading) return 'Loading…';
  if (query.trim()) return 'No events found';
  return { all: 'Nothing to review', untagged: 'Everything has a tag', selected: 'Nothing selected' }[filter];
}

export default function ReviewList({ review }: { review: ImportReview }) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-3">
      {review.days.length === 0 && <p className="p-5 text-sm text-muted-foreground">{emptyText(review)}</p>}
      {review.days.map((day) => (
        <Day key={day.key} day={day} review={review} />
      ))}
    </div>
  );
}
