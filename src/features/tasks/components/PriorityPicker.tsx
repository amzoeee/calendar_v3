'use client';

import { Flag } from 'lucide-react';
import { PRIORITY_LABELS, type Priority } from '@/lib/tasks';
import { PRIORITY_TEXT } from '../priority';

const ORDER: Priority[] = [3, 2, 1, 0];

/** Four flags in a row, highest first; the chosen one is filled. */
export default function PriorityPicker({
  value,
  onChange,
}: {
  value: Priority;
  onChange: (priority: Priority) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Priority" className="flex gap-1">
      {ORDER.map((p) => {
        const on = value === p;
        return (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(p)}
            className={`flex-1 flex items-center justify-center gap-1 rounded border px-1.5 py-1.5 md:py-1 text-xs md:text-[11px] transition-colors cursor-pointer ${
              on ? 'bg-secondary border-ring text-foreground' : 'border-border text-muted-foreground hover:text-foreground'
            }`}
          >
            <Flag
              className={`h-3 w-3 shrink-0 ${PRIORITY_TEXT[p]}`}
              fill={on && p !== 0 ? 'currentColor' : 'none'}
            />
            {PRIORITY_LABELS[p]}
          </button>
        );
      })}
    </div>
  );
}
