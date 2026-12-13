'use client';

import { Globe, Lock } from 'lucide-react';

const OPTIONS = [
  { isPublic: false, label: 'Private', Icon: Lock, hint: 'Only in your Discord DM list' },
  { isPublic: true, label: 'Public', Icon: Globe, hint: "Also in your Discord home channel's list" },
] as const;

/**
 * Whether a task shows in the pinned list in your Discord home channel, or
 * only in the one in your DM with the bot. Styled like PriorityPicker.
 */
export default function VisibilityPicker({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (isPublic: boolean) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Visibility on Discord" className="flex gap-1">
      {OPTIONS.map(({ isPublic, label, Icon, hint }) => {
        const on = value === isPublic;
        return (
          <button
            key={label}
            type="button"
            role="radio"
            aria-checked={on}
            title={hint}
            onClick={() => onChange(isPublic)}
            className={`flex-1 flex items-center justify-center gap-1 rounded border px-1.5 py-1.5 md:py-1 text-xs md:text-[11px] transition-colors cursor-pointer ${
              on ? 'bg-secondary border-ring text-foreground' : 'border-border text-muted-foreground hover:text-foreground'
            }`}
          >
            <Icon className="h-3 w-3 shrink-0" />
            {label}
          </button>
        );
      })}
    </div>
  );
}
