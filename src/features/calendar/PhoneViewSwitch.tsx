import { segment, SEGMENTS } from '@/app/components/buttonStyles';
import type { PhoneView } from './phoneView';

const VIEWS: { key: PhoneView; label: string }[] = [
  { key: 'day', label: 'Day' },
  { key: 'list', label: 'List' },
  { key: 'week', label: 'Week' },
];

export default function PhoneViewSwitch({ view, onChange }: { view: PhoneView; onChange: (view: PhoneView) => void }) {
  return (
    <div role="group" aria-label="View" className={SEGMENTS}>
      {VIEWS.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          aria-pressed={view === key}
          className={`${segment(view === key)} px-2 text-xs`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
