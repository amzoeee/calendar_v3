'use client';

import { useState } from 'react';
import { DIALOG_PRIMARY, DIALOG_QUIET, DIALOG_TITLE } from '@/app/components/dialogStyles';
import Overlay from '@/app/components/Overlay';

export default function BoardNameDialog({
  heading,
  initialValue = '',
  submitLabel,
  onCancel,
  onSubmit,
}: {
  heading: string;
  initialValue?: string;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (name: string) => void;
}) {
  const [name, setName] = useState(initialValue);
  const trimmed = name.trim();

  return (
    <Overlay onClose={onCancel} zIndex={60} aria-label={heading} className="max-w-sm p-5 space-y-4">
      <h2 className={DIALOG_TITLE}>{heading}</h2>
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && trimmed) onSubmit(trimmed);
        }}
        placeholder="List name"
        className="w-full rounded bg-secondary border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
      />
      <div className="flex justify-end gap-2">
        <button
          onClick={onCancel}
          className={DIALOG_QUIET}
        >
          Cancel
        </button>
        <button
          onClick={() => trimmed && onSubmit(trimmed)}
          disabled={!trimmed}
          className={DIALOG_PRIMARY}
        >
          {submitLabel}
        </button>
      </div>
    </Overlay>
  );
}
