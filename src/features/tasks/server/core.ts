// The task writes the web app and the Discord bot share, so a task added,
// completed or removed from either behaves the same. Everything takes the
// user and their timezone explicitly: the web actions read them from the
// session and the tz cookie, the bot routes from the Discord link.
//
// Not a 'use server' module on purpose: every export there becomes an
// endpoint the browser can call, and these trust the userId they're given.

import { db } from '@/db';
import { discordLinks, taskBoards, tasks, taskCompletions, taskTags, tags } from '@/db/schema';
import { eq, and, sql, isNull, inArray, asc } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { dateToServerDbString, browserDatetimeToServerDbString, dateStrInTimeZone } from '@/lib/timezone';
import { computeRemindAt, END_OF_DAY, displayTitle } from '@/lib/taskSchedule';
import { expandRrule } from '@/lib/recurring';
import { MAX_TASK_DEPTH, type NewTaskDetails } from '@/lib/tasks';
import { planTaskNumbers } from '@/lib/taskNumbers';
import { logTaskEvents, type TaskEventSource } from './events';

export type { TaskEventSource } from './events';

// "Now" as a Pacific wall-clock string, the same convention events use.
function now(): string {
  return dateToServerDbString(new Date());
}

/**
 * After any change to a user's tasks: refresh the pages, keep the Discord
 * numbers in step, and tell the bot their pinned lists are out of date.
 */
export async function tasksChanged(userId: number): Promise<void> {
  revalidatePath('/tasks', 'layout');
  assignTaskNumbers(userId);
  await db
    .update(discordLinks)
    .set({ todoPinVersion: sql`${discordLinks.todoPinVersion} + 1` })
    .where(eq(discordLinks.userId, userId));
}

/**
 * Gives every open top-level task a number and takes it off everything
 * else (see planTaskNumbers). One transaction, so two writes can't hand out
 * the same number.
 */
export function assignTaskNumbers(userId: number): void {
  db.transaction((tx) => {
    const rows = tx
      .select({ id: tasks.id, number: tasks.number, parentId: tasks.parentId, completedAt: tasks.completedAt })
      .from(tasks)
      .where(eq(tasks.userId, userId))
      .orderBy(asc(tasks.createdAt), asc(tasks.id))
      .all();
    const plan = planTaskNumbers(
      rows.map((r) => ({ id: r.id, number: r.number, listed: r.parentId == null && r.completedAt == null })),
    );
    // Freed numbers first, so a number moving between tasks never collides.
    const ordered = [...plan].sort(([, a], [, b]) => (a == null ? -1 : b == null ? 1 : 0));
    for (const [id, number] of ordered) {
      tx.update(tasks).set({ number }).where(eq(tasks.id, id)).run();
    }
  });
}

/**
 * Every id in the subtree rooted at `id`, the root included.
 *
 * Recursive rather than "the row plus its direct children" on purpose: it is no
 * harder to write, and it means delete / move / complete already behave
 * correctly at any depth if MAX_TASK_DEPTH is ever raised.
 */
export async function subtreeIds(id: number, userId: number): Promise<number[]> {
  const rows = await db.all<{ id: number }>(sql`
    WITH RECURSIVE sub(id) AS (
      SELECT id FROM tasks WHERE id = ${id} AND user_id = ${userId}
      UNION ALL
      SELECT t.id FROM tasks t JOIN sub ON t.parent_id = sub.id
    )
    SELECT id FROM sub
  `);
  return rows.map((r) => r.id);
}

/**
 * Delete tasks and everything that points at them. Each one is logged as
 * `removed` first; the activity log itself is never deleted.
 *
 * Order matters: task_tags and task_completions both hold a foreign key to
 * tasks with no cascade, so dropping the task rows while either still refers
 * to them fails the constraint and takes the whole action down with it. That
 * is what a tagged task's delete used to do — the row survived and the page
 * came back as a server error.
 */
export async function deleteTaskRows(
  ids: number[],
  userId: number,
  source: TaskEventSource | null = null
): Promise<void> {
  if (ids.length === 0) return;

  await logTaskEvents(userId, ids, 'removed', source);
  await db.delete(taskTags).where(inArray(taskTags.taskId, ids));
  await db.delete(taskCompletions).where(
    and(inArray(taskCompletions.taskId, ids), eq(taskCompletions.userId, userId))
  );
  await db.delete(tasks).where(and(inArray(tasks.id, ids), eq(tasks.userId, userId)));
}

/** Everything deleteTaskRows removes, so Undo can put it back. */
export interface TaskSnapshot {
  tasks: (typeof tasks.$inferSelect)[];
  taskTags: (typeof taskTags.$inferSelect)[];
  completions: (typeof taskCompletions.$inferSelect)[];
}

export const EMPTY_SNAPSHOT: TaskSnapshot = { tasks: [], taskTags: [], completions: [] };

export async function snapshotTaskRows(ids: number[], userId: number): Promise<TaskSnapshot> {
  if (ids.length === 0) return EMPTY_SNAPSHOT;
  return {
    tasks: await db.select().from(tasks).where(and(inArray(tasks.id, ids), eq(tasks.userId, userId))),
    taskTags: await db.select().from(taskTags).where(inArray(taskTags.taskId, ids)),
    completions: await db
      .select()
      .from(taskCompletions)
      .where(and(inArray(taskCompletions.taskId, ids), eq(taskCompletions.userId, userId))),
  };
}

/**
 * Reinserts a snapshot under its original ids, logged as `restored`. Its
 * lists must still exist.
 */
export async function insertTaskSnapshot(
  snapshot: TaskSnapshot,
  userId: number,
  source: TaskEventSource | null = null
): Promise<{ error?: string }> {
  if (snapshot.tasks.length === 0) return {};

  const boardIds = [...new Set(snapshot.tasks.map((t) => t.boardId))];
  const boards = await db
    .select({ id: taskBoards.id })
    .from(taskBoards)
    .where(and(eq(taskBoards.userId, userId), inArray(taskBoards.id, boardIds)));
  if (boards.length !== boardIds.length) return { error: 'Its list has been deleted' };

  const taskIds = new Set(snapshot.tasks.map((t) => t.id));
  const tagIds = [...new Set(snapshot.taskTags.map((l) => l.tagId))];
  const ownTags = new Set(
    tagIds.length
      ? (
          await db
            .select({ id: tags.id })
            .from(tags)
            .where(and(eq(tags.userId, userId), inArray(tags.id, tagIds)))
        ).map((t) => t.id)
      : []
  );

  // Only the rows that were actually missing count as restored.
  const restored: number[] = [];
  db.transaction((tx) => {
    // Parents before children.
    const ordered = [...snapshot.tasks].sort((a, b) => a.depth - b.depth);
    for (const t of ordered) {
      // Its number may have gone to another task since; assignTaskNumbers
      // gives it the smallest free one instead.
      const { changes } = tx.insert(tasks).values({ ...t, userId, number: null }).onConflictDoNothing().run();
      if (changes > 0) restored.push(t.id);
    }
    const links = snapshot.taskTags.filter((l) => taskIds.has(l.taskId) && ownTags.has(l.tagId));
    if (links.length) tx.insert(taskTags).values(links).onConflictDoNothing().run();
    const done = snapshot.completions.filter((c) => taskIds.has(c.taskId));
    if (done.length) {
      tx.insert(taskCompletions).values(done.map((c) => ({ ...c, userId }))).onConflictDoNothing().run();
    }
  });
  await logTaskEvents(userId, restored, 'restored', source);
  return {};
}

/**
 * The deadline a rolling task should move to once the current one is done.
 *
 * Two conditions, and the second is what stops a neglected task from
 * marching through history: the occurrence has to be later than the deadline
 * being retired *and* later than today. Ticking off something that was due
 * three Wednesdays ago moves it to the next Wednesday, not to two Wednesdays
 * ago.
 *
 * Reuses the calendar's RRULE expander rather than reimplementing the
 * stepping, so weekday handling and the Jan 31 -> Feb 28 month clamp come for
 * free.
 */
function nextTaskOccurrence(
  currentDue: string,
  rrule: string,
  todayStr: string
): string | null {
  for (const [start] of expandRrule(currentDue, currentDue, rrule, 400)) {
    if (start > currentDue && start.split(' ')[0] > todayStr) return start;
  }
  return null;
}

/** What a completion did to a rolling task, so Undo can put it back. */
export interface RolledForward {
  taskId: number;
  previousDue: string | null;
  previousCounter: number | null;
  /** Kept as-is, since it may have been set by hand rather than from the offset. */
  previousRemindAt: string | null;
  /** Subtasks the roll reset, so Undo can re-complete exactly those. */
  resetIds: number[];
}

/**
 * Advance a rolling task past the deadline just completed (or skipped).
 *
 * Returns what it changed so the caller can offer a precise undo, or null if
 * the task doesn't roll — either it isn't recurring, or its counter has run
 * out and the series is over.
 */
export async function rollForward(
  taskId: number,
  userId: number,
  subtree: number[],
  tz: string
): Promise<RolledForward | null> {
  const [task] = await db
    .select({
      dueDatetime: tasks.dueDatetime,
      rrule: tasks.rrule,
      counterValue: tasks.counterValue,
      counterEnd: tasks.counterEnd,
      remindAt: tasks.remindAt,
      remindOffsetMinutes: tasks.remindOffsetMinutes,
      remindOffsetDays: tasks.remindOffsetDays,
      remindTimeOfDay: tasks.remindTimeOfDay,
    })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
    .limit(1);

  if (!task?.rrule || !task.dueDatetime) return null;

  // The series can be numbered and finite; when the count runs out the task
  // stops recurring and simply stays done.
  const nextCounter = task.counterValue == null ? null : task.counterValue + 1;
  if (nextCounter != null && task.counterEnd != null && nextCounter > task.counterEnd) {
    await db
      .update(tasks)
      .set({ rrule: null })
      .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)));
    return null;
  }

  const todayStr = dateStrInTimeZone(tz);
  const nextDue = nextTaskOccurrence(task.dueDatetime, task.rrule, todayStr);
  if (!nextDue) return null;

  // The reminder is an offset, so it re-derives from the new deadline. That
  // is the whole reason it isn't stored as a fixed moment.
  const remindAt = computeRemindAt(
    nextDue,
    task.remindOffsetMinutes,
    task.remindOffsetDays,
    task.remindTimeOfDay,
    tz
  );

  // Subtasks are the steps of this occurrence, so they come back open for the
  // next one. Their completion history stays in task_completions.
  const resetIds = subtree.filter((id) => id !== taskId);

  await db
    .update(tasks)
    .set({ completedAt: null, dueDatetime: nextDue, remindAt, counterValue: nextCounter })
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)));

  if (resetIds.length > 0) {
    await db
      .update(tasks)
      .set({ completedAt: null })
      .where(and(inArray(tasks.id, resetIds), eq(tasks.userId, userId)));
  }

  return {
    taskId,
    previousDue: task.dueDatetime,
    previousCounter: task.counterValue,
    previousRemindAt: task.remindAt,
    resetIds,
  };
}

/**
 * The reminder columns for a deadline, from offsets typed in the viewer's
 * timezone. `dueDate` is the deadline as typed; `dueDatetime` is it stored.
 */
export function resolveReminder(
  dueDate: string,
  dueDatetime: string,
  input: {
    remindOffsetMinutes: number | null;
    remindOffsetDays: number | null;
    remindTimeOfDay: string | null;
  },
  tz: string
) {
  for (const offset of [input.remindOffsetMinutes, input.remindOffsetDays]) {
    if (offset != null && !(Number.isInteger(offset) && offset >= 0)) {
      throw new Error('Reminder offset must be a whole number, zero or more');
    }
  }

  // The time of day needs a date to resolve against, and the deadline's own
  // date is the one that matters here.
  let remindTimeOfDay: string | null = null;
  if (input.remindTimeOfDay) {
    const asPacific = browserDatetimeToServerDbString(`${dueDate}T${input.remindTimeOfDay}`, tz);
    remindTimeOfDay = asPacific.split(' ')[1].slice(0, 5);
  }

  return {
    remindAt: computeRemindAt(
      dueDatetime,
      input.remindOffsetMinutes,
      input.remindOffsetDays,
      remindTimeOfDay,
      tz
    ),
    remindOffsetMinutes: input.remindOffsetMinutes,
    remindOffsetDays: input.remindOffsetDays,
    remindTimeOfDay,
  };
}

/**
 * Write the completion state and keep the history table in step.
 *
 * Ticking appends to task_completions; unticking removes the most recent row
 * for that task, so an undo doesn't leave a phantom completion for the stats
 * page to count. The activity log only appends: `completed` or `uncompleted`.
 */
export async function applyCompletion(
  userId: number,
  rows: { id: number; title: string; dueDatetime: string | null; dueAsap: number }[],
  completed: boolean,
  source: TaskEventSource | null = null
): Promise<void> {
  const ids = rows.map((r) => r.id);
  const stamp = completed ? now() : null;

  await db
    .update(tasks)
    .set({ completedAt: stamp })
    .where(and(inArray(tasks.id, ids), eq(tasks.userId, userId)));

  if (completed) {
    await db.insert(taskCompletions).values(
      rows.map((r) => ({
        userId,
        taskId: r.id,
        completedAt: stamp as string,
        titleSnapshot: r.title,
        dueSnapshot: r.dueDatetime,
        asapSnapshot: r.dueAsap,
      }))
    );
  } else {
    for (const id of ids) {
      await db.run(sql`
        DELETE FROM task_completions
        WHERE id = (
          SELECT id FROM task_completions
          WHERE task_id = ${id} AND user_id = ${userId}
          ORDER BY completed_at DESC, id DESC
          LIMIT 1
        )
      `);
    }
  }

  await logTaskEvents(userId, ids, completed ? 'completed' : 'uncompleted', source, stamp ?? undefined);
}

/**
 * Replace a task's tags.
 *
 * The join table keys on tag id, so this is a plain delete-and-reinsert — no
 * cascading of names the way events.tag needs. Tag ids that aren't the
 * caller's are dropped rather than trusted.
 */
export async function replaceTaskTags(
  taskId: number,
  userId: number,
  tagIds: number[]
): Promise<void> {
  await db.delete(taskTags).where(eq(taskTags.taskId, taskId));
  if (tagIds.length === 0) return;

  const owned = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(inArray(tags.id, tagIds), eq(tags.userId, userId)));
  const allowed = new Set(owned.map((t) => t.id));

  const rows = [...new Set(tagIds)]
    .filter((id) => allowed.has(id))
    .map((tagId) => ({ taskId, tagId }));
  if (rows.length > 0) await db.insert(taskTags).values(rows);
}

export interface CreateTaskInput extends NewTaskDetails {
  /** The text the title was parsed from, kept for "Not a date". */
  sourceText?: string | null;
  /** The title that text was read as (see tasks.sourceTitle). */
  sourceTitle?: string | null;
}

/** Adds a task. Dates in `details` are wall-clock in `tz`. */
export async function createTask(
  userId: number,
  tz: string,
  boardId: number,
  title: string,
  parentId: number | null = null,
  details: CreateTaskInput = {},
  source: TaskEventSource | null = null
): Promise<number> {
  const trimmed = title.trim();
  if (!trimmed) throw new Error('Task title is required');

  const [board] = await db
    .select({ id: taskBoards.id })
    .from(taskBoards)
    .where(and(eq(taskBoards.id, boardId), eq(taskBoards.userId, userId)))
    .limit(1);
  if (!board) throw new Error('Board not found');

  let depth = 0;
  if (parentId != null) {
    const [parent] = await db
      .select({ depth: tasks.depth, boardId: tasks.boardId })
      .from(tasks)
      .where(and(eq(tasks.id, parentId), eq(tasks.userId, userId)))
      .limit(1);
    if (!parent) throw new Error('Parent task not found');
    if (parent.boardId !== boardId) throw new Error('Parent task is on another board');

    depth = parent.depth + 1;
    if (depth > MAX_TASK_DEPTH) throw new Error('Subtasks cannot be nested further');
  }

  // orderIndex is scoped to (boardId, parentId) — siblings order among
  // themselves. New top-level tasks go to the top of the list; new subtasks
  // append below their existing siblings, where you'd expect a step to land.
  const siblingScope = and(
    eq(tasks.userId, userId),
    eq(tasks.boardId, boardId),
    parentId == null ? isNull(tasks.parentId) : eq(tasks.parentId, parentId)
  );
  const [{ minOrder, maxOrder }] = await db
    .select({
      minOrder: sql<number>`coalesce(min(${tasks.orderIndex}), 0)`,
      maxOrder: sql<number>`coalesce(max(${tasks.orderIndex}), 0)`,
    })
    .from(tasks)
    .where(siblingScope);

  const orderIndex = parentId == null ? minOrder - 1 : maxOrder + 1;

  // A day-only deadline is stored at the end of its day, the same convention
  // setTaskScheduleAction uses, so the two can't disagree about what "due
  // Friday" sorts as.
  const dueDatetime = details.dueDate
    ? browserDatetimeToServerDbString(
        `${details.dueDate}T${details.dueTime || END_OF_DAY}`,
        tz
      )
    : null;
  const reminder =
    details.dueDate && dueDatetime
      ? resolveReminder(details.dueDate, dueDatetime, {
          remindOffsetMinutes: details.dueTime ? (details.remindOffsetMinutes ?? null) : null,
          remindOffsetDays: details.dueTime ? null : (details.remindOffsetDays ?? null),
          remindTimeOfDay: details.dueTime ? null : (details.remindTimeOfDay ?? null),
        }, tz)
      : null;

  const [created] = await db
    .insert(tasks)
    .values({
      userId,
      boardId,
      parentId,
      depth,
      orderIndex,
      title: trimmed,
      dueDatetime,
      dueHasTime: dueDatetime && details.dueTime ? 1 : 0,
      dueAsap: !dueDatetime && details.asap ? 1 : 0,
      priority: details.priority ?? 0,
      // A repeat rolls forward from a deadline, so it needs one.
      rrule: dueDatetime ? (details.rrule ?? null) : null,
      sourceText: details.sourceText ?? null,
      sourceTitle: details.sourceText ? (details.sourceTitle ?? trimmed) : null,
      isPublic: details.isPublic ? 1 : 0,
      ...reminder,
    })
    .returning({ id: tasks.id });

  if (details.tagIds?.length) {
    await replaceTaskTags(created.id, userId, details.tagIds);
  }
  await logTaskEvents(userId, [created.id], 'created', source);

  await tasksChanged(userId);
  return created.id;
}

/**
 * Tick or untick a task, optionally carrying its subtree with it.
 *
 * Returns the ids it actually changed — not the whole subtree — so Undo can put
 * back exactly what moved. A subtask that was already ticked before its parent
 * was completed stays ticked when the parent is un-ticked.
 */
export async function setTaskCompleted(
  userId: number,
  tz: string,
  id: number,
  completed: boolean,
  cascade: boolean,
  source: TaskEventSource | null = null
): Promise<{ changed: number[]; rolled: RolledForward | null }> {
  const candidateIds = cascade ? await subtreeIds(id, userId) : [id];
  if (candidateIds.length === 0) throw new Error('Task not found');

  const rows = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      counterValue: tasks.counterValue,
      completedAt: tasks.completedAt,
      dueDatetime: tasks.dueDatetime,
      dueAsap: tasks.dueAsap,
    })
    .from(tasks)
    .where(and(inArray(tasks.id, candidateIds), eq(tasks.userId, userId)));

  const changing = rows.filter((r) => Boolean(r.completedAt) !== completed);
  if (changing.length === 0) return { changed: [], rolled: null };

  await applyCompletion(
    userId,
    // The snapshot records what was finished, so a numbered task has to have
    // its counter resolved — "Problem Set {n}" is the template, not the thing
    // that got done.
    changing.map((r) => ({
      id: r.id,
      title: displayTitle(r.title, r.counterValue),
      dueDatetime: r.dueDatetime,
      dueAsap: r.dueAsap,
    })),
    completed,
    source
  );

  // A recurring task doesn't stay done — the completion is recorded, then the
  // task moves to its next deadline. This is why task_completions exists: the
  // row's own completedAt is about to be cleared again.
  const rolled = completed
    ? await rollForward(id, userId, candidateIds, tz)
    : null;

  await tasksChanged(userId);
  return { changed: changing.map((r) => r.id), rolled };
}

/**
 * Move a task and everything under it to another board. The subtree keeps
 * its internal shape; only the root rejoins the top level of its new board,
 * above whatever is already there.
 */
export async function moveTaskToBoard(userId: number, id: number, boardId: number): Promise<void> {
  const [board] = await db
    .select({ id: taskBoards.id })
    .from(taskBoards)
    .where(and(eq(taskBoards.id, boardId), eq(taskBoards.userId, userId)))
    .limit(1);
  if (!board) throw new Error('Board not found');

  const ids = await subtreeIds(id, userId);
  if (ids.length === 0) throw new Error('Task not found');

  const [{ minOrder }] = await db
    .select({ minOrder: sql<number>`coalesce(min(${tasks.orderIndex}), 0)` })
    .from(tasks)
    .where(and(eq(tasks.userId, userId), eq(tasks.boardId, boardId), isNull(tasks.parentId)));

  await db
    .update(tasks)
    .set({ boardId })
    .where(and(inArray(tasks.id, ids), eq(tasks.userId, userId)));

  await db
    .update(tasks)
    .set({ parentId: null, depth: 0, orderIndex: minOrder - 1 })
    .where(and(eq(tasks.id, id), eq(tasks.userId, userId)));
}

/**
 * Sets a deadline ("YYYY-MM-DD", optional "HH:MM", wall-clock in `tz`), or
 * clears it, or makes the task ASAP. A reminder keeps its offset and moves
 * with the deadline; no deadline means no reminder, and no repeat either,
 * since a repeat rolls on from a deadline.
 */
export async function setTaskDue(
  userId: number,
  tz: string,
  id: number,
  due: { date: string; time: string | null } | null,
  asap = false
): Promise<void> {
  const [task] = await db
    .select({
      rrule: tasks.rrule,
      remindOffsetMinutes: tasks.remindOffsetMinutes,
      remindOffsetDays: tasks.remindOffsetDays,
      remindTimeOfDay: tasks.remindTimeOfDay,
    })
    .from(tasks)
    .where(and(eq(tasks.id, id), eq(tasks.userId, userId)))
    .limit(1);
  if (!task) throw new Error('Task not found');

  if (!due) {
    await db
      .update(tasks)
      .set({
        dueDatetime: null,
        dueHasTime: 0,
        dueAsap: asap ? 1 : 0,
        rrule: null,
        counterValue: null,
        counterEnd: null,
        remindAt: null,
        remindOffsetMinutes: null,
        remindOffsetDays: null,
        remindTimeOfDay: null,
      })
      .where(and(eq(tasks.id, id), eq(tasks.userId, userId)));
    return;
  }

  const dueDatetime = browserDatetimeToServerDbString(`${due.date}T${due.time || END_OF_DAY}`, tz);
  await db
    .update(tasks)
    .set({
      dueDatetime,
      dueHasTime: due.time ? 1 : 0,
      dueAsap: 0,
      remindAt: computeRemindAt(dueDatetime, task.remindOffsetMinutes, task.remindOffsetDays, task.remindTimeOfDay, tz),
    })
    .where(and(eq(tasks.id, id), eq(tasks.userId, userId)));
}

/**
 * Public tasks show in the Discord home channel's pinned list; private ones
 * only in the DM list and the web app. Returns false when there is no such task.
 */
export async function setTaskPublic(userId: number, id: number, isPublic: boolean): Promise<boolean> {
  const result = await db
    .update(tasks)
    .set({ isPublic: isPublic ? 1 : 0 })
    .where(and(eq(tasks.id, id), eq(tasks.userId, userId)));
  if (result.changes === 0) return false;
  await tasksChanged(userId);
  return true;
}

/** Deletes a task and its subtasks; the snapshot is what Undo puts back. */
export async function deleteTask(
  userId: number,
  id: number,
  source: TaskEventSource | null = null
): Promise<TaskSnapshot> {
  const ids = await subtreeIds(id, userId);
  if (ids.length === 0) throw new Error('Task not found');

  const snapshot = await snapshotTaskRows(ids, userId);
  await deleteTaskRows(ids, userId, source);

  await tasksChanged(userId);
  return snapshot;
}

