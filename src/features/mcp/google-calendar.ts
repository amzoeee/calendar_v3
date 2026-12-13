import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpCaller } from '@/lib/mcp-tokens';
import { dateToServerDbString, dbStringToUtcMillis } from '@/lib/timezone';
import type { UsageName } from '@/lib/usage-catalog';
import { GoogleApiError, type GoogleEvent, type GoogleEventTime } from '@/features/google-calendar/google';
import { withGoogleCalendar } from '@/features/google-calendar/server/connection';
import type { ToolResult } from './server';
import { formatToolTime, parseToolTime, TIME_HELP } from './time';

// Google Calendar holds plans; trackurtime's own events record time actually
// spent. These tools read and write Google only and never copy between them.

const MAX_LISTED = 500;
const PAGE_SIZE = 250;

type Run = <A>(name: UsageName, fn: (args: A) => Promise<object>) => (args: A) => Promise<ToolResult>;

/** A tool time input as RFC 3339 in UTC, which is what Google wants. */
function toGoogleTime(input: string, timeZone: string): string {
  return new Date(dbStringToUtcMillis(parseToolTime(input, timeZone))).toISOString();
}

/** Timed events in the token's zone, like every other tool's output; all-day ones as dates (end exclusive). */
function timeOut(t: GoogleEventTime, timeZone: string): string {
  if (t.date) return t.date;
  return formatToolTime(dateToServerDbString(new Date(t.dateTime!)), timeZone);
}

function eventOut(e: GoogleEvent, timeZone: string, opts: { description?: boolean; link?: boolean } = {}) {
  return {
    id: e.id,
    title: e.summary ?? '(no title)',
    start: timeOut(e.start, timeZone),
    end: timeOut(e.end, timeZone),
    ...(e.start.date ? { all_day: true } : {}),
    ...(e.recurringEventId ? { recurring: true } : {}),
    ...(e.location ? { location: e.location } : {}),
    ...(opts.description && e.description ? { description: e.description } : {}),
    ...(opts.link && e.htmlLink ? { link: e.htmlLink } : {}),
  };
}

export const GOOGLE_CALENDAR_INSTRUCTIONS =
  'Google Calendar (get_calendar_events, create_calendar_event, delete_calendar_event) is the user\'s plan, kept in Google only. ' +
  'It is separate from trackurtime\'s events, which record time actually spent: nothing is copied between the two.';

export function registerGoogleCalendarTools(server: McpServer, caller: McpCaller, run: Run): void {
  const { userId, timeZone } = caller;

  server.registerTool(
    'get_calendar_events',
    {
      title: 'Get Google Calendar events',
      description:
        'Lists events on the user\'s Google Calendar (their plans, not time tracked in trackurtime) overlapping [start, end), soonest first. ' +
        'Recurring events come back as their individual occurrences. All-day events have dates instead of times, with an exclusive end.',
      inputSchema: {
        start: z.string().describe(TIME_HELP),
        end: z.string().describe(TIME_HELP),
        include_description: z.boolean().optional().describe('Include each event\'s description. Off by default to keep results small.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run('mcp.get_calendar_events', async (args: { start: string; end: string; include_description?: boolean }) => {
      const timeMin = toGoogleTime(args.start, timeZone);
      const timeMax = toGoogleTime(args.end, timeZone);
      if (timeMax <= timeMin) throw new Error('`end` must be after `start`.');

      return withGoogleCalendar(userId, async (api) => {
        const items: GoogleEvent[] = [];
        let pageToken: string | undefined;
        do {
          const page = await api.listEvents({ timeMin, timeMax, maxResults: PAGE_SIZE, pageToken });
          items.push(...page.items);
          pageToken = page.nextPageToken;
        } while (pageToken && items.length < MAX_LISTED);
        return {
          events: items.slice(0, MAX_LISTED).map((e) => eventOut(e, timeZone, { description: args.include_description })),
          ...(pageToken || items.length > MAX_LISTED ? { truncated: `Only the first ${MAX_LISTED}; narrow the range.` } : {}),
        };
      });
    }),
  );

  server.registerTool(
    'create_calendar_event',
    {
      title: 'Create Google Calendar event',
      description:
        'Adds an event to the user\'s Google Calendar, for plans. It does not log time in trackurtime; use create_event for time already spent. ' +
        'Returns the event\'s id and link; delete_calendar_event with that id undoes it.',
      inputSchema: {
        title: z.string().min(1),
        start: z.string().describe(TIME_HELP),
        end: z.string().describe(TIME_HELP),
        description: z.string().optional(),
        location: z.string().optional(),
      },
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    run('mcp.create_calendar_event', async (args: { title: string; start: string; end: string; description?: string; location?: string }) => {
      const start = toGoogleTime(args.start, timeZone);
      const end = toGoogleTime(args.end, timeZone);
      if (end <= start) throw new Error('`end` must be after `start`.');

      return withGoogleCalendar(userId, async (api) => {
        const created = await api.insertEvent({
          summary: args.title.trim(),
          ...(args.description ? { description: args.description } : {}),
          ...(args.location ? { location: args.location } : {}),
          // The zone makes Google show it, and repeat it if edited, in the
          // user's local time rather than UTC.
          start: { dateTime: start, timeZone },
          end: { dateTime: end, timeZone },
        });
        return { created: eventOut(created, timeZone, { description: true, link: true }) };
      });
    }),
  );

  server.registerTool(
    'delete_calendar_event',
    {
      title: 'Delete Google Calendar event',
      description:
        'Deletes one event from the user\'s Google Calendar by the id get_calendar_events or create_calendar_event gave. ' +
        'For a recurring event, the id of one occurrence deletes only that occurrence. ' +
        'Returns the event in full, so create_calendar_event can put it back.',
      inputSchema: { id: z.string().min(1) },
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    run('mcp.delete_calendar_event', async ({ id }: { id: string }) =>
      withGoogleCalendar(userId, async (api) => {
        let event: GoogleEvent;
        try {
          event = await api.getEvent(id);
        } catch (error) {
          if (error instanceof GoogleApiError && error.status === 404) throw new Error(`No Google Calendar event with id "${id}".`);
          throw error;
        }
        if (event.status === 'cancelled') throw new Error(`Google Calendar event "${id}" is already deleted.`);
        await api.deleteEvent(id);
        return { deleted: eventOut(event, timeZone, { description: true }) };
      }),
    ),
  );
}
