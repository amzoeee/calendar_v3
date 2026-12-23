'use client';

/** A row of choices with one picked, for switching what a view shows. */
export default function SegmentedControl<T extends string | number>({
  label,
  options,
  value,
  onChange,
  stretch = false,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Fills the width, split evenly. */
  stretch?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="shrink-0 flex items-center gap-0.5 p-0.5 bg-card border border-border rounded-lg">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={`px-2.5 sm:px-3 py-1.5 sm:py-1 text-xs sm:text-sm font-medium whitespace-nowrap rounded-md transition cursor-pointer ${stretch ? 'flex-1' : ''} ${
            value === o.value ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
