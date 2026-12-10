'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { stageLogAction } from '@/features/import/server/actions';
import { getBrowserTimeZone } from '@/lib/timezone';
import DateInput from '@/app/components/DateInput';

const PLACEHOLDER =
  'Paste Discord text log here...\n\nExample:\n--- Today at 9:00 AM ---\n900 Wake up\n930 Breakfast\n1030 Work\n1200 Lunch';

interface Props {
  /** `full` is the Settings layout; `compact` fits the daily sidebar and mobile sheet. */
  variant?: 'full' | 'compact';
  rows?: number;
  autoFocus?: boolean;
  onStaged?: () => void;
}

/** Pastes a Discord log into pending events, then opens the day it resolved to. */
export default function LogImportForm({ variant = 'full', rows, autoFocus, onStaged }: Props) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [dateOverride, setDateOverride] = useState('');
  const [error, setError] = useState('');
  const [staging, setStaging] = useState(false);

  const stage = async () => {
    setError('');
    if (!text.trim()) {
      setError('Paste some log text first.');
      return;
    }

    setStaging(true);
    try {
      const res = await stageLogAction(text, dateOverride || null, getBrowserTimeZone());
      if (res?.error) {
        setError(res.error);
      } else if (res?.success && res.dateUsed) {
        setText('');
        setDateOverride('');
        onStaged?.();
        router.push(`/calendar/${res.dateUsed}`);
      }
    } catch (e) {
      setError((e instanceof Error && e.message) || 'Network error staging log');
    }
    setStaging(false);
  };

  const textarea = (
    <textarea
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          stage();
        }
      }}
      placeholder={PLACEHOLDER}
      rows={rows ?? (variant === 'full' ? 6 : 4)}
      autoFocus={autoFocus}
      aria-label="Discord log"
      className="block w-full rounded bg-secondary border border-border px-3 py-2 text-xs font-mono text-foreground resize-vertical focus:outline-none focus:ring-1 focus:ring-primary"
    />
  );

  const stageButton = (
    <button
      type="button"
      onClick={stage}
      disabled={staging}
      className="px-4 py-2 bg-primary hover:bg-muted disabled:opacity-50 text-primary-foreground rounded text-xs font-bold transition cursor-pointer shrink-0"
    >
      {staging ? 'Staging...' : variant === 'full' ? 'Stage Discord Log' : 'Stage'}
    </button>
  );

  const errorText = error && <p className="text-xs text-red-400 mt-1">{error}</p>;

  if (variant === 'compact') {
    return (
      <div className="space-y-2">
        {textarea}
        <div className="flex items-end gap-2">
          <div className="flex-1 min-w-0">
            <label className="block text-[10px] font-semibold text-muted-foreground uppercase">
              Date <span className="font-normal">(optional)</span>
            </label>
            <DateInput
              value={dateOverride}
              onChange={setDateOverride}
              className="mt-1 block w-full rounded bg-secondary border border-border px-2 py-1.5 text-xs text-foreground"
            />
          </div>
          {stageButton}
        </div>
        {errorText}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-end gap-3">
        <div className="w-full lg:w-48">
          <label className="block text-xs font-semibold text-muted-foreground uppercase">
            Date Override <span className="text-muted-foreground font-normal">(optional)</span>
          </label>
          <DateInput
            value={dateOverride}
            onChange={setDateOverride}
            className="mt-1 block w-full rounded bg-secondary border border-border px-3 py-1.5 text-xs text-foreground"
          />
        </div>
        {stageButton}
      </div>
      <div>{textarea}</div>
      {errorText}
    </div>
  );
}
