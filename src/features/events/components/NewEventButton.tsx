import { Plus } from 'lucide-react';

/** The round + in the calendar's bottom-right corner. */
export default function NewEventButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="New event"
      title="New event"
      className="absolute right-4 bottom-4 md:right-7 md:bottom-7 z-30 h-13 w-13 md:h-14 md:w-14 rounded-full bg-primary text-primary-foreground shadow-xl shadow-black/40 flex items-center justify-center cursor-pointer hover:brightness-110 transition"
    >
      <Plus className="h-6 w-6" strokeWidth={2.25} />
    </button>
  );
}
