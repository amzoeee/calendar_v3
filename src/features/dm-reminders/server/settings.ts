// Each person's reminder DM switches. Server only.

import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { discordLinks, dmReminderSettings } from '@/db/schema';
import { getGoogleCalendarConnection, googleCalendarConfig } from '@/features/google-calendar/server/connection';
import { CALENDAR_LEAD_OPTIONS, DEFAULT_CALENDAR_LEAD } from '../schedule';

export interface DmReminderSettings {
  taskReminders: boolean;
  /** Minutes before an event; null is off. */
  calendarLeadMinutes: number | null;
  overdueDigest: boolean;
}

export const DEFAULT_DM_REMINDER_SETTINGS: DmReminderSettings = {
  taskReminders: true,
  calendarLeadMinutes: DEFAULT_CALENDAR_LEAD,
  overdueDigest: true,
};

type Row = typeof dmReminderSettings.$inferSelect;

/** A row as settings, the defaults when there's none. */
export function settingsOf(row: Pick<Row, 'taskReminders' | 'calendarLeadMinutes' | 'overdueDigest'> | null | undefined): DmReminderSettings {
  if (!row) return DEFAULT_DM_REMINDER_SETTINGS;
  return {
    taskReminders: row.taskReminders === 1,
    calendarLeadMinutes: row.calendarLeadMinutes,
    overdueDigest: row.overdueDigest === 1,
  };
}

export async function getDmReminderSettings(userId: number): Promise<DmReminderSettings> {
  const [row] = await db.select().from(dmReminderSettings).where(eq(dmReminderSettings.userId, userId)).limit(1);
  return settingsOf(row);
}

/** Whether calendar reminders can run: Google connected, not yet, or not on this server. */
export type CalendarState = 'connected' | 'disconnected' | 'unavailable';

export interface DmReminderView {
  settings: DmReminderSettings;
  calendar: CalendarState;
}

/** For Settings; null until a Discord account is linked, since the DMs need somewhere to go. */
export async function getDmReminderView(userId: number): Promise<DmReminderView | null> {
  const [link] = await db.select({ id: discordLinks.id }).from(discordLinks).where(eq(discordLinks.userId, userId)).limit(1);
  if (!link) return null;
  const calendar: CalendarState = !googleCalendarConfig()
    ? 'unavailable'
    : (await getGoogleCalendarConnection(userId))
      ? 'connected'
      : 'disconnected';
  return { settings: await getDmReminderSettings(userId), calendar };
}

export function isCalendarLead(value: unknown): value is number | null {
  return value === null || (CALENDAR_LEAD_OPTIONS as readonly unknown[]).includes(value);
}

export async function updateDmReminderSettings(userId: number, change: Partial<DmReminderSettings>): Promise<void> {
  const set: Partial<Row> = {};
  if (change.taskReminders !== undefined) set.taskReminders = change.taskReminders ? 1 : 0;
  if (change.overdueDigest !== undefined) set.overdueDigest = change.overdueDigest ? 1 : 0;
  if (change.calendarLeadMinutes !== undefined) {
    if (!isCalendarLead(change.calendarLeadMinutes)) throw new Error('Not a lead time Settings offers');
    set.calendarLeadMinutes = change.calendarLeadMinutes;
  }
  if (Object.keys(set).length === 0) return;
  await db
    .insert(dmReminderSettings)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: dmReminderSettings.userId, set });
}

/** Google dropped the calendar connection; the next poll DMs the person once. */
export async function noteCalendarRevoked(userId: number, at = new Date()): Promise<void> {
  const set = { calendarRevokedAt: at.toISOString() };
  await db.insert(dmReminderSettings).values({ userId, ...set }).onConflictDoUpdate({ target: dmReminderSettings.userId, set });
}
