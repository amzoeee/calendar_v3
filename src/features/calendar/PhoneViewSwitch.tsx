import type { PhoneView } from './phoneView';

const VIEWS: { key: PhoneView; label: string }[] = [
  { key: 'day', label: 'Day' },
  { key: 'list', label: 'List' },
  { key: 'week', label: 'Week' },
];

export default function PhoneViewSwitch({ view, onChange }: { view: PhoneView; onChange: (view: PhoneView) => void }) {
  return (
    <div role="group" aria-label="View" className="shrink-0 flex p-0.75 rounded-[9px] bg-card border border-border">
      {VIEWS.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          aria-pressed={view === key}
          className={`h-7 px-2 rounded-md text-xs font-medium cursor-pointer ${
            view === key ? 'bg-secondary text-foreground' : 'text-muted-foreground'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
