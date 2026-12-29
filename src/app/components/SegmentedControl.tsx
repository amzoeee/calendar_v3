'use client';

import { segment, SEGMENTS } from '@/app/components/buttonStyles';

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
    <div role="group" aria-label={label} className={SEGMENTS}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={`${segment(value === o.value)} px-2.5 sm:px-3 text-xs sm:text-sm ${stretch ? 'flex-1' : ''}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
