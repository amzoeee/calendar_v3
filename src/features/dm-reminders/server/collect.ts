// What the bot should DM right now: task reminders, calendar events, the
// 9am overdue digest and the one-off "Google disconnected" notice. The bot
// polls for these like it does for queued messages and the pinned lists.
//
// Each DM is claimed (recorded in dm_reminders_sent) as it's handed to the
// bot, so a reminder goes out at most once even if the bot crashes after
// sending. A DM that fails for a passing reason is released back, and the
// next poll tries again while it's still fresh.

import { and, desc, eq, inArray, isNotNull, isNull, lt, or, between } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { db } from '@/db';
import { discordLinks, dmReminderSettings, dmRemindersSent, googleCalendarConnections, tasks } from '@/db/schema';
import { googleCalendarConfig } from '@/features/google-calendar/server/connection';
import { dueView } from '@/lib/discord-todos-format';
import { listTodos, type TodoItem } from '@/lib/discord-todos';
import { displayTitle } from '@/lib/taskSchedule';
import { dateToServerDbString, SERVER_TIMEZONE } from '@/lib/timezone';
import {
  arrivedTaskReminders,
  digestDayDue,
  digestKey,
  eventsToRemind,
  eventTimeLabel,
  occurrenceTag,
  reasonToSend,
  STALE_MS,
  startsIn,
  wallClockIn,
  type TaskReminderReason,
} from '../schedule';
import { dropFeed, upcomingEvents } from './calendar-feed';
import { settingsOf } from './settings';

const KEEP_SENT_MS = 2 * 24 * 60 * 60 * 1000;
// Room either side of the hour, for clock changes, before the exact check.
const QUERY_SLACK_MS = 60 * 60 * 1000;

interface Claim {
  userId: number;
  discordUserId: string;
  /** What to release if the DM can't be sent. */
  keys: string[];
}

export type DmReminder = Claim &
  (
    | {
        kind: 'task';
        taskId: number;
        /** For the buttons; see occurrenceTag. */
        occurrence: string;
        reason: TaskReminderReason;
        title: string;
        /** Subtasks have no number; they name their parent instead. */
        number: number | null;
        parentTitle: string | null;
        /** "Today 5pm", or null without a deadline. */
        due: string | null;
      }
    | { kind: 'event'; title: string; startsIn: string; time: string; location: string | null; link: string | null }
    | { kind: 'digest'; tasks: TodoItem[] }
    | { kind: 'calendar_revoked' }
  );

interface Recipient {
  userId: number;
  discordUserId: string;
  timeZone: string;
  taskReminders: boolean;
  calendarLeadMinutes: number | null;
  overdueDigest: boolean;
  calendarRevokedAt: string | null;
}

/**
 * Whether something else already gave the person their overdue tasks for
 * `day`, so the 9am digest would repeat it. The Claude morning brief will
 * answer this once it exists; until then nothing does.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the hook's shape, for when it has an answer
export function overdueDigestCoveredBy(userId: number, day: string): boolean {
  return false;
}

/** Records the DM as sent; false when it already was. */
function claim(userId: number, key: string, now: Date): boolean {
  const result = db
    .insert(dmRemindersSent)
    .values({ userId, key, sentAt: now.toISOString() })
    .onConflictDoNothing()
    .run();
  return result.changes === 1;
}

/** Undoes claims for DMs the bot couldn't send, so the next poll retries them. */
export function releaseDmReminders(releases: { userId: number; keys: string[] }[]): void {
  for (const { userId, keys } of releases) {
    if (keys.length === 0) continue;
    db.delete(dmRemindersSent)
      .where(and(eq(dmRemindersSent.userId, userId), inArray(dmRemindersSent.key, keys)))
      .run();
  }
}

/**
 * Everyone with a linked Discord account, with their settings. Several
 * links go to the most recently linked one, like message_me_on_discord.
 */
function recipients(): Recipient[] {
  const rows = db
    .select({
      id: discordLinks.id,
      userId: discordLinks.userId,
      discordUserId: discordLinks.discordUserId,
      timeZone: discordLinks.timeZone,
      settings: dmReminderSettings,
    })
    .from(discordLinks)
    .leftJoin(dmReminderSettings, eq(dmReminderSettings.userId, discordLinks.userId))
    .orderBy(desc(discordLinks.id))
    .all();
  const byUser = new Map<number, Recipient>();
  for (const row of rows) {
    if (byUser.has(row.userId)) continue;
    byUser.set(row.userId, {
      userId: row.userId,
      discordUserId: row.discordUserId,
      timeZone: row.timeZone || SERVER_TIMEZONE,
      ...settingsOf(row.settings),
      calendarRevokedAt: row.settings?.calendarRevokedAt ?? null,
    });
  }
  return [...byUser.values()];
}

function taskReminders(people: Recipient[], now: Date): DmReminder[] {
  const byUser = new Map(people.filter((p) => p.taskReminders).map((p) => [p.userId, p]));
  if (byUser.size === 0) return [];

  // Stored times are Pacific wall clock; a generous string range narrows
  // the rows, and arrivedTaskReminders makes the exact call.
  const from = dateToServerDbString(new Date(now.getTime() - STALE_MS - QUERY_SLACK_MS));
  const to = dateToServerDbString(new Date(now.getTime() + QUERY_SLACK_MS));
  const parent = alias(tasks, 'parent');
  const rows = db
    .select({
      id: tasks.id,
      userId: tasks.userId,
      title: tasks.title,
      counterValue: tasks.counterValue,
      number: tasks.number,
      remindAt: tasks.remindAt,
      dueDatetime: tasks.dueDatetime,
      dueHasTime: tasks.dueHasTime,
      dueAsap: tasks.dueAsap,
      parentTitle: parent.title,
      parentCounter: parent.counterValue,
    })
    .from(tasks)
    .leftJoin(parent, eq(parent.id, tasks.parentId))
    .where(
      and(
        inArray(tasks.userId, [...byUser.keys()]),
        isNull(tasks.completedAt),
        or(
          and(isNotNull(tasks.remindAt), between(tasks.remindAt, from, to)),
          and(eq(tasks.dueHasTime, 1), between(tasks.dueDatetime, from, to)),
        ),
      ),
    )
    .all();

  const rowById = new Map(rows.map((r) => [r.id, r]));
  const out: DmReminder[] = [];
  for (const candidate of arrivedTaskReminders(rows, now.getTime())) {
    const row = rowById.get(candidate.taskId)!;
    const person = byUser.get(row.userId)!;
    const claimed = candidate.moments.filter((m) => claim(row.userId, m.key, now));
    const reason = reasonToSend(claimed.map((m) => m.reason));
    if (!reason) continue;
    const nowLocal = wallClockIn(now.getTime(), person.timeZone);
    out.push({
      kind: 'task',
      userId: row.userId,
      discordUserId: person.discordUserId,
      keys: claimed.map((m) => m.key),
      taskId: row.id,
      occurrence: occurrenceTag(row.dueDatetime),
      reason,
      title: displayTitle(row.title, row.counterValue),
      number: row.number,
      parentTitle: row.parentTitle == null ? null : displayTitle(row.parentTitle, row.parentCounter),
      due: dueView(row, person.timeZone, nowLocal)?.label ?? null,
    });
  }
  return out;
}

function calendarReminders(people: Recipient[], now: Date): DmReminder[] {
  const out: DmReminder[] = [];

  // Said once per disconnection, whatever the lead time is now, and only
  // while it's news: someone linking Discord weeks later isn't told.
  for (const person of people) {
    if (!person.calendarRevokedAt) continue;
    if (now.getTime() - Date.parse(person.calendarRevokedAt) > KEEP_SENT_MS) continue;
    const key = `calendar-revoked:${person.calendarRevokedAt}`;
    if (claim(person.userId, key, now)) {
      out.push({ kind: 'calendar_revoked', userId: person.userId, discordUserId: person.discordUserId, keys: [key] });
    }
  }

  if (!googleCalendarConfig()) return out;
  const connected = new Set(
    db
      .select({ userId: googleCalendarConnections.userId })
      .from(googleCalendarConnections)
      .all()
      .map((r) => r.userId),
  );
  for (const person of people) {
    if (person.calendarLeadMinutes == null || !connected.has(person.userId)) {
      dropFeed(person.userId);
      continue;
    }
    const events = upcomingEvents(person.userId, person.calendarLeadMinutes, now.getTime());
    for (const event of eventsToRemind(events, now.getTime(), person.calendarLeadMinutes)) {
      if (!claim(person.userId, event.key, now)) continue;
      out.push({
        kind: 'event',
        userId: person.userId,
        discordUserId: person.discordUserId,
        keys: [event.key],
        title: event.title,
        startsIn: startsIn(event.startMs, now.getTime()),
        time: eventTimeLabel(event.startMs, event.endMs, person.timeZone),
        location: event.location,
        link: event.link,
      });
    }
  }
  return out;
}

async function digests(people: Recipient[], now: Date): Promise<DmReminder[]> {
  const out: DmReminder[] = [];
  for (const person of people) {
    if (!person.overdueDigest) continue;
    const day = digestDayDue(now.getTime(), person.timeZone);
    if (!day) continue;
    // Claimed even when nothing's overdue, so the digest is the 9am picture
    // and a task falling overdue at 9:30 doesn't send one then.
    const key = digestKey(day);
    if (!claim(person.userId, key, now)) continue;
    if (overdueDigestCoveredBy(person.userId, day)) continue;
    const overdue = (await listTodos(person.userId, person.timeZone)).filter((t) => t.overdue && !t.done);
    if (overdue.length === 0) continue;
    out.push({ kind: 'digest', userId: person.userId, discordUserId: person.discordUserId, keys: [key], tasks: overdue });
  }
  return out;
}

/** Claims and returns every reminder DM due now. */
export async function collectDmReminders(now = new Date()): Promise<DmReminder[]> {
  db.delete(dmRemindersSent)
    .where(lt(dmRemindersSent.sentAt, new Date(now.getTime() - KEEP_SENT_MS).toISOString()))
    .run();
  const people = recipients();
  return [...taskReminders(people, now), ...calendarReminders(people, now), ...(await digests(people, now))];
}
