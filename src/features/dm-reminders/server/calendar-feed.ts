// Upcoming Google Calendar events per person, for the event reminders. The
// bot polls every half minute, but Google is asked at most every few
// minutes per person, for a window long enough to cover the lead time until
// the next ask. A poll never waits on Google: it reads what was fetched
// last and starts a refresh in the background when that's old.

import type { GoogleEvent } from '@/features/google-calendar/google';
import { GoogleCalendarRevoked, withGoogleCalendar } from '@/features/google-calendar/server/connection';
import { recordError } from '@/lib/error-log';
import { noteCalendarRevoked } from './settings';

export const REFRESH_MS = 5 * 60_000;
// Past the lead time, so an event coming into range before the next refresh is already known.
const WINDOW_EXTRA_MS = 60 * 60_000;
const MAX_EVENTS = 100;

interface Feed {
  fetchedAt: number;
  leadMinutes: number;
  events: GoogleEvent[];
  refreshing: boolean;
  lastError: string | null;
}

const feeds = new Map<number, Feed>();

/**
 * The events last fetched for this person (empty until the first fetch
 * lands), starting a refresh when they're older than REFRESH_MS or were
 * fetched for a different lead time.
 */
export function upcomingEvents(userId: number, leadMinutes: number, nowMs = Date.now()): GoogleEvent[] {
  let feed = feeds.get(userId);
  if (!feed) {
    feed = { fetchedAt: 0, leadMinutes, events: [], refreshing: false, lastError: null };
    feeds.set(userId, feed);
  }
  const stale = nowMs - feed.fetchedAt >= REFRESH_MS || feed.leadMinutes !== leadMinutes;
  if (stale && !feed.refreshing) void refresh(userId, feed, leadMinutes, nowMs);
  return feed.events;
}

/** Forgets someone's events, e.g. once they turn calendar reminders off. */
export function dropFeed(userId: number): void {
  feeds.delete(userId);
}

async function refresh(userId: number, feed: Feed, leadMinutes: number, nowMs: number): Promise<void> {
  feed.refreshing = true;
  try {
    const list = await withGoogleCalendar(userId, (api) =>
      api.listEvents({
        timeMin: new Date(nowMs).toISOString(),
        timeMax: new Date(nowMs + leadMinutes * 60_000 + WINDOW_EXTRA_MS).toISOString(),
        maxResults: MAX_EVENTS,
      }),
    );
    feed.events = list.items ?? [];
    feed.leadMinutes = leadMinutes;
    feed.lastError = null;
  } catch (error) {
    if (error instanceof GoogleCalendarRevoked) {
      // The connection is gone, so polling stops until they reconnect.
      feeds.delete(userId);
      await noteCalendarRevoked(userId, new Date(nowMs));
      return;
    }
    // Keep the last events and try again at the next refresh. Logged once
    // per new failure, so a Google outage doesn't fill the error log.
    const message = error instanceof Error ? error.message : String(error);
    if (message !== feed.lastError) {
      console.error(`[dm-reminders] calendar fetch for user ${userId} failed:`, message);
      recordError({ source: 'app', location: 'dm-reminders calendar', message, userId });
    }
    feed.lastError = message;
  } finally {
    feed.fetchedAt = nowMs;
    feed.refreshing = false;
  }
}
