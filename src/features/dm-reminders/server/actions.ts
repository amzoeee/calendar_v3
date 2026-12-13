'use server';

import { revalidatePath } from 'next/cache';
import { requireAuth } from '@/lib/auth';
import { track } from '@/lib/usage';
import { isCalendarLead, updateDmReminderSettings, type DmReminderSettings } from './settings';

/** A reminder kind switched from Settings → Discord Bot. */
export async function setDmReminderAction(change: Partial<DmReminderSettings>): Promise<{ error?: string }> {
  const session = await requireAuth();
  if (change.calendarLeadMinutes !== undefined && !isCalendarLead(change.calendarLeadMinutes)) {
    return { error: 'Pick one of the listed times.' };
  }
  track(session.userId, 'reminders.settings', { kinds: Object.keys(change).join(',') });
  await updateDmReminderSettings(session.userId, change);
  revalidatePath('/settings');
  return {};
}
