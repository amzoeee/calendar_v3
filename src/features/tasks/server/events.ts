// The task activity log (task_events): one row per task created, completed,
// uncompleted, removed or restored, with a snapshot of the task at the time.
// Collected for to-do statistics; nothing reads it yet.
//
// Written from the task core (./core), the functions every path goes through,
// so the web app, the Discord bot and MCP all record the same way.

import { db } from '@/db';
import { taskBoards, taskEvents, tasks, taskTags, tags, TASK_EVENT_KINDS, TASK_EVENT_SOURCES } from '@/db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import { dateToServerDbString } from '@/lib/timezone';
import { displayTitle } from '@/lib/taskSchedule';

export type TaskEventKind = (typeof TASK_EVENT_KINDS)[number];
export type TaskEventSource = (typeof TASK_EVENT_SOURCES)[number];

/**
 * Appends a `kind` event for each of the user's tasks in `ids`, snapshotting
 * them as they are now. A removal has to be logged before the rows go.
 * `at` is a Pacific wall-clock string; it defaults to now.
 */
export async function logTaskEvents(
  userId: number,
  ids: number[],
  kind: TaskEventKind,
  source: TaskEventSource | null = null,
  at: string = dateToServerDbString(new Date()),
): Promise<void> {
  if (ids.length === 0) return;

  const rows = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      counterValue: tasks.counterValue,
      boardId: tasks.boardId,
      boardName: taskBoards.name,
      priority: tasks.priority,
      dueDatetime: tasks.dueDatetime,
      dueHasTime: tasks.dueHasTime,
      dueAsap: tasks.dueAsap,
      rrule: tasks.rrule,
      isPublic: tasks.isPublic,
      parentId: tasks.parentId,
      depth: tasks.depth,
    })
    .from(tasks)
    .leftJoin(taskBoards, eq(taskBoards.id, tasks.boardId))
    .where(and(inArray(tasks.id, ids), eq(tasks.userId, userId)));
  if (rows.length === 0) return;

  const tagRows = await db
    .select({ taskId: taskTags.taskId, name: tags.name })
    .from(taskTags)
    .innerJoin(tags, eq(tags.id, taskTags.tagId))
    .where(inArray(taskTags.taskId, rows.map((r) => r.id)));
  const tagsOf = (taskId: number) => tagRows.filter((t) => t.taskId === taskId).map((t) => t.name);

  await db.insert(taskEvents).values(
    rows.map(({ id, title, counterValue, ...snapshot }) => ({
      ...snapshot,
      userId,
      taskId: id,
      kind,
      source,
      at,
      title: displayTitle(title, counterValue),
      tags: tagsOf(id),
    })),
  );
}
