'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import Select from '@/app/components/Select';
import { CALENDAR_LEAD_OPTIONS } from '@/features/dm-reminders/schedule';
import type { DmReminderSettings, DmReminderView } from '@/features/dm-reminders/server/settings';
import { setDmReminderAction } from '@/features/dm-reminders/server/actions';

// 0 stands for off in the picker, whose values can't be null.
const LEAD_OPTIONS = [
  { value: 0, label: 'Off' },
  ...CALENDAR_LEAD_OPTIONS.map((m) => ({ value: m, label: m === 60 ? '1 hour before' : `${m} min before` })),
];

function Switch({ on, label, disabled, onToggle }: { on: boolean; label: string; disabled: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className="shrink-0 rounded-full p-1 -m-1 disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
    >
      <span className={`relative block h-4 w-7 rounded-full transition-colors ${on ? 'bg-primary' : 'bg-muted-foreground/40'}`}>
        <span
          className={`absolute top-0.5 h-3 w-3 rounded-full bg-background transition-[left] ${on ? 'left-3.5' : 'left-0.5'}`}
        />
      </span>
    </button>
  );
}

function Row({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-4 px-3 py-2.5">
      <div className="min-w-0">
        <p className="text-xs font-semibold text-foreground">{title}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {children}
    </li>
  );
}

/** Which DMs the bot sends, inside Settings → Discord Bot. Shown once an account is linked. */
export default function DiscordReminders({ settings, calendar }: DmReminderView) {
  const router = useRouter();
  // Shown at once, put back if the save fails.
  const [shown, setShown] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (change: Partial<DmReminderSettings>) => {
    const before = shown;
    setShown({ ...shown, ...change });
    setError('');
    setBusy(true);
    const res = await setDmReminderAction(change).catch(() => ({ error: 'Couldn’t save that. Try again.' }));
    setBusy(false);
    if (res.error) {
      setShown(before);
      setError(res.error);
      return;
    }
    router.refresh();
  };

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-foreground">Reminders by DM</h3>
      <ul className="rounded bg-secondary border border-border divide-y divide-border">
        <Row title="Tasks" hint="When a reminder or a timed deadline arrives">
          <Switch
            on={shown.taskReminders}
            label="DM task reminders"
            disabled={busy}
            onToggle={() => save({ taskReminders: !shown.taskReminders })}
          />
        </Row>
        {calendar !== 'unavailable' && (
          <Row
            title="Calendar events"
            hint={calendar === 'connected' ? 'From your Google Calendar' : 'Connect Google Calendar below to turn these on'}
          >
            {calendar === 'connected' && (
              <Select<number>
                value={shown.calendarLeadMinutes ?? 0}
                options={LEAD_OPTIONS}
                onChange={(m) => save({ calendarLeadMinutes: m || null })}
                disabled={busy}
                aria-label="When to DM before a calendar event"
                className="shrink-0 rounded bg-card border border-border px-2 py-1 text-xs text-foreground cursor-pointer disabled:opacity-50"
              />
            )}
          </Row>
        )}
        <Row title="Overdue tasks" hint="Daily at 9am, when any are overdue">
          <Switch
            on={shown.overdueDigest}
            label="DM overdue tasks at 9am"
            disabled={busy}
            onToggle={() => save({ overdueDigest: !shown.overdueDigest })}
          />
        </Row>
      </ul>
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
