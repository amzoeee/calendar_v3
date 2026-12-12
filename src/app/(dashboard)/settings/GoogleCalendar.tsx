'use client';

import React, { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarClock, Link2Off } from 'lucide-react';
import { useConfirm } from '@/app/components/ConfirmDialog';
import type { GoogleCalendarView } from '@/features/google-calendar/server/connection';
import { disconnectGoogleCalendarAction } from '@/features/google-calendar/server/actions';

export default function GoogleCalendar({ connection }: { connection: GoogleCalendarView | null }) {
  const router = useRouter();
  const { confirm } = useConfirm();
  const [isDisconnecting, setIsDisconnecting] = useState(false);

  // The OAuth callback reports a failure as `?google_error=`. Keep it in state
  // and clear the URL, so a refresh doesn't show it again.
  const errorParam = useSearchParams().get('google_error');
  const [error, setError] = useState(errorParam ?? '');
  useEffect(() => {
    if (errorParam) router.replace('/settings', { scroll: false });
  }, [errorParam, router]);

  const handleDisconnect = async () => {
    const ok = await confirm({
      title: 'Disconnect Google Calendar?',
      message: 'Claude loses access right away. Events it added stay in your calendar.',
      confirmLabel: 'Disconnect',
      destructive: true,
    });
    if (!ok) return;
    setIsDisconnecting(true);
    await disconnectGoogleCalendarAction();
    setIsDisconnecting(false);
    router.refresh();
  };

  return (
    <section id="google-calendar" className="bg-card rounded-xl border border-border p-4 lg:p-6 space-y-6 scroll-mt-4">
      <div className="flex items-center gap-3">
        <CalendarClock className="h-5 w-5 text-primary" />
        <h2 className="text-xl font-bold tracking-tight">Google Calendar</h2>
      </div>
      <p className="text-xs text-muted-foreground">
        Lets Claude add events to your Google Calendar and read upcoming ones through the MCP server. They don&apos;t count
        as tracked time.
      </p>

      {connection ? (
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 rounded bg-secondary border border-border px-3 py-2">
          <span className="text-xs text-foreground">
            <span className="font-semibold">{connection.accountName ?? 'Connected'}</span>
            <span className="ml-2 text-muted-foreground">
              {connection.calendarId === 'primary' ? 'primary calendar' : connection.calendarId}
            </span>
          </span>
          <button
            onClick={handleDisconnect}
            disabled={isDisconnecting}
            className="flex items-center gap-1 text-xs text-red-400 hover:text-red-300 disabled:opacity-50 transition cursor-pointer"
          >
            <Link2Off className="h-3.5 w-3.5" />
            {isDisconnecting ? 'Disconnecting...' : 'Disconnect'}
          </button>
        </div>
      ) : (
        // A plain link, not next/link: prefetching it would start a sign-in.
        <a
          href="/api/google-calendar/connect"
          onClick={() => setError('')}
          className="inline-block px-4 py-2 bg-primary hover:bg-muted text-primary-foreground rounded text-xs font-bold transition cursor-pointer"
        >
          Connect Google Calendar
        </a>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}
