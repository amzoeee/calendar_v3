// The buttons under a task reminder DM: Complete, Snooze 1h, Tomorrow 9am.
// Completing goes through the same task core as the web app and /tdc, so
// subtasks go with it and a repeat rolls on. Snoozing moves only the
// reminder, never the deadline.

import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { tasks } from '@/db/schema';
import { setTaskCompleted } from '@/features/tasks/server/core';
import { dueView } from '@/lib/discord-todos-format';
import { displayTitle } from '@/lib/taskSchedule';
import { pacificDbStringToDate } from '@/lib/timezone';
import { momentLabel, occurrenceTag, snoozedRemindAt, wallClockIn, type SnoozeAction } from '../schedule';

export type ReminderAction = 'complete' | SnoozeAction;

export type ReminderActionResult =
  | { ok: true; action: 'complete'; title: string; next: string | null }
  | { ok: true; action: SnoozeAction; title: string; until: string }
  // 'moved': the task was completed and rolled on, or its date was changed,
  // since the DM was sent.
  | { ok: false; error: 'not_found' | 'already_done' | 'moved' };

export async function actOnReminder(
  userId: number,
  timeZone: string,
  taskId: number,
  action: ReminderAction,
  occurrence: string | null,
  now = new Date(),
): Promise<ReminderActionResult> {
  // Only the owner's own task, so a button can't reach anyone else's.
  const [task] = await db
    .select({
      title: tasks.title,
      counterValue: tasks.counterValue,
      completedAt: tasks.completedAt,
      dueDatetime: tasks.dueDatetime,
    })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
    .limit(1);
  if (!task) return { ok: false, error: 'not_found' };
  if (task.completedAt) return { ok: false, error: 'already_done' };
  if (occurrence != null && occurrence !== occurrenceTag(task.dueDatetime)) return { ok: false, error: 'moved' };
  const title = displayTitle(task.title, task.counterValue);

  if (action === 'complete') {
    const { rolled } = await setTaskCompleted(userId, timeZone, taskId, true, true, 'discord');
    let next: string | null = null;
    if (rolled) {
      const [row] = await db
        .select({ dueDatetime: tasks.dueDatetime, dueHasTime: tasks.dueHasTime, dueAsap: tasks.dueAsap })
        .from(tasks)
        .where(eq(tasks.id, taskId));
      next = dueView(row, timeZone, wallClockIn(now.getTime(), timeZone))?.label ?? null;
    }
    return { ok: true, action, title, next };
  }

  const remindAt = snoozedRemindAt(action, now.getTime(), timeZone);
  await db.update(tasks).set({ remindAt }).where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)));
  revalidatePath('/tasks', 'layout');
  return { ok: true, action, title, until: momentLabel(pacificDbStringToDate(remindAt).getTime(), now.getTime(), timeZone) };
}
