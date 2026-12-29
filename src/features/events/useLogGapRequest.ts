'use client';

import { useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import type { MinuteRange } from './dragCreate';

// Links older than this (a reload, or back/forward) don't reopen the draft.
const FRESH_MS = 60_000;

/**
 * Handles `?log=<minute>&at=<ms>` from the sidebar's "Log … to now": opens a
 * draft today from that minute to now.
 */
export function useLogGapRequest(start: (day: string, range: MinuteRange) => void) {
  const params = useSearchParams();
  const handled = useRef<string | null>(null);
  const log = params.get('log');
  const at = params.get('at');

  useEffect(() => {
    if (log === null || at === null || handled.current === at) return;
    handled.current = at;
    if (Date.now() - Number(at) > FRESH_MS) return;
    const now = new Date();
    const startMin = Number(log);
    const endMin = now.getHours() * 60 + now.getMinutes();
    if (!Number.isFinite(startMin) || endMin <= startMin) return;
    start(now.toLocaleDateString('en-CA'), { startMin, endMin });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [log, at]);
}
