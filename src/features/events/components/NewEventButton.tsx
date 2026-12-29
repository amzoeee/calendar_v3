import { ROUND_PRIMARY } from '@/app/components/buttonStyles';
import { Plus } from 'lucide-react';

/** The round + in the calendar's bottom-right corner. */
export default function NewEventButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="New event"
      title="New event"
      className={`${ROUND_PRIMARY} absolute right-4 bottom-4 md:right-7 md:bottom-7 z-30`}
    >
      <Plus className="h-6 w-6" strokeWidth={2.25} />
    </button>
  );
}
