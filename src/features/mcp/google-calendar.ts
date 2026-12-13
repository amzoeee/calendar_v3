import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpCaller } from '@/lib/mcp-tokens';
import { dateToServerDbString, dbStringToUtcMillis } from '@/lib/timezone';
import type { UsageName } from '@/lib/usage-catalog';
import { GoogleApiError, type CalendarApi, type GoogleEvent, type GoogleEventTime, type NewGoogleEvent } from '@/features/google-calendar/google';
import { buildRecurrence, type Repeat } from '@/features/google-calendar/recurrence';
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

/** An RFC 3339 instant as YYYY-MM-DDTHH:MM on the wall clock in `timeZone`. */
function wallClock(iso: string, timeZone: string): string {
  return formatToolTime(dateToServerDbString(new Date(iso)), timeZone).slice(0, 16);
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
    ...(e.recurrence?.length ? { repeat: e.recurrence } : {}),
    ...(e.location ? { location: e.location } : {}),
    ...(opts.description && e.description ? { description: e.description } : {}),
    ...(opts.link && e.htmlLink ? { link: e.htmlLink } : {}),
  };
}

export const GOOGLE_CALENDAR_INSTRUCTIONS =
  'Google Calendar (get_calendar_events, create_calendar_event, update_calendar_event, delete_calendar_event) is the user\'s plan, kept in Google only. ' +
  'It is separate from trackurtime\'s events, which record time actually spent: nothing is copied between the two. ' +
  'For anything on a schedule, make one repeating event rather than an event per date.';

const repeatInput = z
  .object({
    rule: z
      .string()
      .min(1)
      .describe(
        'A standard RRULE: FREQ (DAILY, WEEKLY, MONTHLY or YEARLY), and any of INTERVAL, BYDAY, BYMONTHDAY, BYMONTH, BYSETPOS, COUNT, UNTIL (YYYYMMDD, the last day it can happen). ' +
          'E.g. "FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261218" for Mondays and Wednesdays until Dec 18, "FREQ=MONTHLY;BYDAY=1FR" for the first Friday of each month. ' +
          'Starts on the event\'s start date, which should be the first occurrence.',
      ),
    except: z.array(z.string()).optional().describe('Dates (YYYY-MM-DD) to skip, such as a holiday.'),
  })
  .describe('Makes the event repeat. Use this for anything on a schedule instead of one event per date.');

/** Reads an event, saying plainly when there's no such event. */
async function existingEvent(api: CalendarApi, id: string): Promise<GoogleEvent> {
  let event: GoogleEvent;
  try {
    event = await api.getEvent(id);
  } catch (error) {
    if (error instanceof GoogleApiError && error.status === 404) throw new Error(`No Google Calendar event with id "${id}".`);
    throw error;
  }
  if (event.status === 'cancelled') throw new Error(`Google Calendar event "${id}" is already deleted.`);
  return event;
}

interface UpdateArgs {
  id: string;
  whole_series?: boolean;
  title?: string;
  start?: string;
  end?: string;
  description?: string;
  location?: string;
  repeat?: Repeat;
}

/**
 * The patch for update_calendar_event, and which event it goes to: the event
 * itself, or for `whole_series` on an occurrence, its series, with new times
 * moving the series by as much as they move that occurrence.
 */
async function planUpdate(api: CalendarApi, args: UpdateArgs, timeZone: string): Promise<{ target: GoogleEvent; patch: Partial<NewGoogleEvent> }> {
  const event = await existingEvent(api, args.id);
  const occurrence = Boolean(event.recurringEventId);
  if (args.repeat && occurrence && !args.whole_series) {
    throw new Error('One occurrence can\'t have its own repeat. Pass whole_series: true to change the series\' repeat.');
  }
  const target = occurrence && args.whole_series ? await existingEvent(api, event.recurringEventId!) : event;
  const zone = target.start.timeZone ?? timeZone;

  const patch: Partial<NewGoogleEvent> = {
    ...(args.title !== undefined ? { summary: args.title.trim() } : {}),
    ...(args.description !== undefined ? { description: args.description } : {}),
    ...(args.location !== undefined ? { location: args.location } : {}),
  };

  if (args.start !== undefined || args.end !== undefined) {
    if (!event.start.dateTime || !event.end.dateTime || !target.start.dateTime || !target.end.dateTime) {
      throw new Error('This tool changes the times of timed events only, not all-day ones.');
    }
    // Moves are measured on the event the id names, then applied to the target. For the
    // series, from the occurrence's own slot, in case it had been moved on its own.
    const slot = target !== event ? event.originalStartTime?.dateTime : undefined;
    const from = slot
      ? { start: Date.parse(slot), end: Date.parse(slot) + Date.parse(target.end.dateTime) - Date.parse(target.start.dateTime) }
      : { start: Date.parse(event.start.dateTime), end: Date.parse(event.end.dateTime) };
    const start = args.start !== undefined ? Date.parse(toGoogleTime(args.start, timeZone)) : from.start;
    // Moving only the start keeps the length.
    const end = args.end !== undefined ? Date.parse(toGoogleTime(args.end, timeZone)) : from.end + (start - from.start);
    if (end <= start) throw new Error('`end` must be after `start`.');
    patch.start = { dateTime: new Date(Date.parse(target.start.dateTime) + (start - from.start)).toISOString(), timeZone: zone };
    patch.end = { dateTime: new Date(Date.parse(target.end.dateTime) + (end - from.end)).toISOString(), timeZone: zone };
  }

  if (args.repeat) {
    const first = patch.start?.dateTime ?? target.start.dateTime;
    if (!first) throw new Error('Only timed events can repeat here, not all-day ones.');
    patch.recurrence = buildRecurrence(args.repeat, { local: wallClock(first, zone), timeZone: zone });
  }

  if (Object.keys(patch).length === 0) throw new Error('Nothing to change: give a title, start, end, description, location or repeat.');
  return { target, patch };
}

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
        'For anything on a schedule, such as a class every Monday and Wednesday or a weekly meeting, make one event with `repeat` rather than an event per date: ' +
        'Google shows every occurrence, and one change or delete covers them all. ' +
        'Returns the event\'s id and link; delete_calendar_event with that id undoes it, the whole series for a repeating event.',
      inputSchema: {
        title: z.string().min(1),
        start: z.string().describe(`${TIME_HELP}. For a repeating event, the first occurrence.`),
        end: z.string().describe(TIME_HELP),
        description: z.string().optional(),
        location: z.string().optional(),
        repeat: repeatInput.optional(),
      },
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    run('mcp.create_calendar_event', async (args: { title: string; start: string; end: string; description?: string; location?: string; repeat?: Repeat }) => {
      const start = toGoogleTime(args.start, timeZone);
      const end = toGoogleTime(args.end, timeZone);
      if (end <= start) throw new Error('`end` must be after `start`.');
      const recurrence = args.repeat ? buildRecurrence(args.repeat, { local: wallClock(start, timeZone), timeZone }) : null;

      return withGoogleCalendar(userId, async (api) => {
        const created = await api.insertEvent({
          summary: args.title.trim(),
          ...(args.description ? { description: args.description } : {}),
          ...(args.location ? { location: args.location } : {}),
          // The zone makes Google show it, and repeat it if edited, in the
          // user's local time rather than UTC.
          start: { dateTime: start, timeZone },
          end: { dateTime: end, timeZone },
          ...(recurrence ? { recurrence } : {}),
        });
        return { created: eventOut(created, timeZone, { description: true, link: true }) };
      });
    }),
  );

  server.registerTool(
    'update_calendar_event',
    {
      title: 'Update Google Calendar event',
      description:
        'Changes an event on the user\'s Google Calendar: its title, times, description, location or repeat. Only the fields given change. ' +
        '`id` is from get_calendar_events or create_calendar_event. ' +
        'For one occurrence of a repeating event (recurring: true), whole_series false changes just that occurrence, and true changes every occurrence: ' +
        'new times then move each one by as much as they move this one. Changing a series only from some date on isn\'t supported; say so. ' +
        'Returns the event before and after, so another update can undo it.',
      inputSchema: {
        id: z.string().min(1),
        whole_series: z.boolean().optional().describe('For an occurrence of a repeating event: change the whole series. Off by default.'),
        title: z.string().min(1).optional(),
        start: z.string().optional().describe(`${TIME_HELP}. Moving only the start keeps the length.`),
        end: z.string().optional().describe(TIME_HELP),
        description: z.string().optional(),
        location: z.string().optional(),
        repeat: repeatInput.optional().describe('Replaces the repeat of the event or series. To stop it, give an UNTIL.'),
      },
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    run('mcp.update_calendar_event', async (args: UpdateArgs) =>
      withGoogleCalendar(userId, async (api) => {
        const { target, patch } = await planUpdate(api, args, timeZone);
        const updated = await api.patchEvent(target.id, patch);
        return {
          before: eventOut(target, timeZone, { description: true }),
          updated: eventOut(updated, timeZone, { description: true, link: true }),
        };
      }),
    ),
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
        const event = await existingEvent(api, id);
        await api.deleteEvent(id);
        return { deleted: eventOut(event, timeZone, { description: true }) };
      }),
    ),
  );
}
