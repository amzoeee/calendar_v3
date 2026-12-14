// The task activity log (task_events): one row per task created, completed,
// uncompleted, deleted, restored or updated, with a snapshot of the task at
// the time. Written by the task core, so the web app and MCP log the same way.

import { db } from '@/db';
import { taskBoards, taskEvents, tasks, taskTags, tags, TASK_EVENT_KINDS, type TaskEventSnapshot } from '@/db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import { dateToServerDbString } from '@/lib/timezone';
import { displayTitle } from '@/lib/taskSchedule';

export type TaskEventKind = (typeof TASK_EVENT_KINDS)[number];

/** Who made a change: the web app, or MCP with the token it came in on. */
export type TaskActor = { source: 'web' } | { source: 'mcp'; tokenId: number };

export const WEB: TaskActor = { source: 'web' };

/** The user's tasks in `ids` as the log records them. */
export async function taskEventSnapshots(userId: number, ids: number[]): Promise<Map<number, TaskEventSnapshot>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      counterValue: tasks.counterValue,
      boardId: tasks.boardId,
      board: taskBoards.name,
      dueDatetime: tasks.dueDatetime,
      dueHasTime: tasks.dueHasTime,
      rrule: tasks.rrule,
      isStarred: tasks.isStarred,
    })
    .from(tasks)
    .leftJoin(taskBoards, eq(taskBoards.id, tasks.boardId))
    .where(and(inArray(tasks.id, ids), eq(tasks.userId, userId)));
  const tagRows = await db
    .select({ taskId: taskTags.taskId, name: tags.name })
    .from(taskTags)
    .innerJoin(tags, eq(tags.id, taskTags.tagId))
    .where(inArray(taskTags.taskId, ids))
    .orderBy(tags.orderIndex, tags.id);

  return new Map(
    rows.map((r) => [
      r.id,
      {
        title: displayTitle(r.title, r.counterValue),
        board_id: r.boardId,
        board: r.board,
        tags: tagRows.filter((t) => t.taskId === r.id).map((t) => t.name),
        due: r.dueDatetime,
        due_has_time: r.dueHasTime === 1,
        repeat: r.rrule,
        starred: r.isStarred === 1,
      },
    ]),
  );
}

async function insertEvents(userId: number, snapshots: Map<number, TaskEventSnapshot>, kind: TaskEventKind, actor: TaskActor) {
  if (snapshots.size === 0) return;
  const at = dateToServerDbString(new Date());
  await db.insert(taskEvents).values(
    [...snapshots].map(([taskId, snapshot]) => ({
      userId,
      taskId,
      kind,
      source: actor.source,
      tokenId: actor.source === 'mcp' ? actor.tokenId : null,
      at,
      snapshot,
    })),
  );
}

/** Logs `kind` for each of the user's tasks in `ids`, as they are now. Log a delete before the rows go. */
export async function logTaskEvents(userId: number, ids: number[], kind: TaskEventKind, actor: TaskActor): Promise<void> {
  await insertEvents(userId, await taskEventSnapshots(userId, ids), kind, actor);
}

const sameTags = (a: string[], b: string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

/**
 * Logs `updated` for each task in `before` whose title, due, board or tags
 * differ now. Other edits (notes, star, repeat) aren't logged on their own.
 */
export async function logTaskUpdates(userId: number, before: Map<number, TaskEventSnapshot>, actor: TaskActor): Promise<void> {
  const after = await taskEventSnapshots(userId, [...before.keys()]);
  const changed = new Map(
    [...after].filter(([id, now]) => {
      const was = before.get(id)!;
      return was.title !== now.title || was.due !== now.due || was.board_id !== now.board_id || !sameTags(was.tags, now.tags);
    }),
  );
  await insertEvents(userId, changed, 'updated', actor);
}
