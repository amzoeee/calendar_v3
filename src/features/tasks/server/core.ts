// The task writes the web actions and the MCP tools share, so a task changed
// from either behaves the same and lands in the activity log the same way.
// Everything takes the user, and where dates are involved their timezone,
// explicitly: the actions read them from the session and the tz cookie, MCP
// from its token.
//
// Not a 'use server' module on purpose: every export there becomes an
// endpoint the browser can call, and these trust the userId they're given.

import { db } from '@/db';
import { taskBoards, tasks, taskCompletions, taskTags, tags } from '@/db/schema';
import { eq, and, sql, isNull, inArray } from 'drizzle-orm';
import { dateToServerDbString, browserDatetimeToServerDbString, dateStrInTimeZone } from '@/lib/timezone';
import { computeRemindAt, END_OF_DAY, displayTitle } from '@/lib/taskSchedule';
import { expandRrule } from '@/lib/recurring';
import { MAX_TASK_DEPTH, type NewTaskDetails } from '@/lib/tasks';
import { logTaskEvents, logTaskUpdates, taskEventSnapshots, type TaskActor } from './events';

// "Now" as a Pacific wall-clock string, the same convention events use.
function now(): string {
  return dateToServerDbString(new Date());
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
 * Delete tasks and everything that points at them.
 *
 * Order matters: task_tags and task_completions both hold a foreign key to
 * tasks with no cascade, so dropping the task rows while either still refers
 * to them fails the constraint and takes the whole action down with it. That
 * is what a tagged task's delete used to do — the row survived and the page
 * came back as a server error.
 */
async function deleteTaskRows(ids: number[], userId: number): Promise<void> {
  if (ids.length === 0) return;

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

async function snapshotTaskRows(ids: number[], userId: number): Promise<TaskSnapshot> {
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
 * Reinserts a snapshot under its original ids and returns the ids that went
 * back in. Its lists must still exist. The snapshot comes back from the client,
 * so nothing in it is trusted: boards, tags and parents must be the user's, and
 * only rows this call inserted get their tags and completions back.
 */
async function insertTaskSnapshot(snapshot: TaskSnapshot, userId: number): Promise<{ error?: string; restored: number[] }> {
  if (snapshot.tasks.length === 0) return { restored: [] };

  const boardIds = [...new Set(snapshot.tasks.map((t) => t.boardId))];
  const boards = await db
    .select({ id: taskBoards.id })
    .from(taskBoards)
    .where(and(eq(taskBoards.userId, userId), inArray(taskBoards.id, boardIds)));
  if (boards.length !== boardIds.length) return { error: 'Its list has been deleted', restored: [] };

  const taskIds = new Set(snapshot.tasks.map((t) => t.id));
  const outsideParents = [
    ...new Set(snapshot.tasks.map((t) => t.parentId).filter((p): p is number => p != null && !taskIds.has(p))),
  ];
  if (outsideParents.length) {
    const parents = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), inArray(tasks.id, outsideParents)));
    if (parents.length !== outsideParents.length) return { error: 'Its parent task has been deleted', restored: [] };
  }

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

  const restored = db.transaction((tx) => {
    const inserted = new Set<number>();
    // Parents before children, and a subtask only under a parent that went back in.
    const ordered = [...snapshot.tasks].sort((a, b) => a.depth - b.depth);
    for (const t of ordered) {
      if (t.parentId != null && taskIds.has(t.parentId) && !inserted.has(t.parentId)) continue;
      const row = tx.insert(tasks).values({ ...t, userId }).onConflictDoNothing().returning({ id: tasks.id }).get();
      if (row) inserted.add(row.id);
    }
    const links = snapshot.taskTags.filter((l) => inserted.has(l.taskId) && ownTags.has(l.tagId));
    if (links.length) tx.insert(taskTags).values(links).onConflictDoNothing().run();
    const done = snapshot.completions.filter((c) => inserted.has(c.taskId));
    if (done.length) {
      tx.insert(taskCompletions).values(done.map((c) => ({ ...c, userId }))).onConflictDoNothing().run();
    }
    return [...inserted];
  });
  return { restored };
}

/** Deletes the user's tasks in `ids` (whole subtrees: the caller collects them). The snapshot is what Undo puts back. */
export async function deleteTasks(userId: number, ids: number[], actor: TaskActor): Promise<TaskSnapshot> {
  const snapshot = await snapshotTaskRows(ids, userId);
  await logTaskEvents(userId, ids, 'deleted', actor);
  await deleteTaskRows(ids, userId);
  return snapshot;
}

/** Deletes a task and its subtasks. */
export async function deleteTask(userId: number, id: number, actor: TaskActor): Promise<TaskSnapshot> {
  const ids = await subtreeIds(id, userId);
  if (ids.length === 0) throw new Error('Task not found');
  return deleteTasks(userId, ids, actor);
}

/** Puts back what deleteTasks removed. Tasks that are already back are left alone. */
export async function restoreTasks(
  userId: number,
  snapshot: TaskSnapshot,
  actor: TaskActor
): Promise<{ error?: string; restored: number[] }> {
  const res = await insertTaskSnapshot(snapshot, userId);
  await logTaskEvents(userId, res.restored, 'restored', actor);
  return res;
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
async function rollForward(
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

/** Move a rolling task on without recording it as done. */
export async function skipOccurrence(userId: number, tz: string, taskId: number, actor: TaskActor): Promise<void> {
  const subtree = await subtreeIds(taskId, userId);
  if (subtree.length === 0) throw new Error('Task not found');
  const before = await taskEventSnapshots(userId, [taskId]);
  await rollForward(taskId, userId, subtree, tz);
  await logTaskUpdates(userId, before, actor);
}

/**
 * Move a deadline, carrying the reminder with it.
 *
 * The reminder is stored as an offset precisely so this is possible: the
 * materialised `remindAt` is re-derived from the new deadline rather than left
 * pointing at the old one.
 */
export async function setDeadline(
  userId: number,
  tz: string,
  taskId: number,
  dueDatetime: string,
  actor: TaskActor
): Promise<void> {
  const [task] = await db
    .select({
      remindOffsetMinutes: tasks.remindOffsetMinutes,
      remindOffsetDays: tasks.remindOffsetDays,
      remindTimeOfDay: tasks.remindTimeOfDay,
    })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
    .limit(1);
  if (!task) throw new Error('Task not found');

  const before = await taskEventSnapshots(userId, [taskId]);
  await db
    .update(tasks)
    .set({
      dueDatetime,
      remindAt: computeRemindAt(
        dueDatetime,
        task.remindOffsetMinutes,
        task.remindOffsetDays,
        task.remindTimeOfDay,
        tz
      ),
    })
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)));
  await logTaskUpdates(userId, before, actor);
}

/**
 * The reminder columns for a deadline, from offsets typed in the viewer's
 * timezone. `dueDate` is the deadline as typed; `dueDatetime` is it stored.
 */
function resolveReminder(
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

/** What the web composer sends, plus what MCP can set when adding. */
export interface CreateTaskInput extends NewTaskDetails {
  description?: string | null;
  starred?: boolean;
  /** Needs a dueDate: a repeat rolls forward from its deadline. */
  rrule?: string | null;
}

/** Adds a task. Dates in `details` are wall-clock in `tz`. */
export async function createTask(
  userId: number,
  tz: string,
  boardId: number,
  title: string,
  parentId: number | null,
  details: CreateTaskInput,
  actor: TaskActor
): Promise<number> {
  const trimmed = title.trim();
  if (!trimmed) throw new Error('Task title is required');
  if (details.rrule && !details.dueDate) throw new Error('Give the task a deadline before it can repeat');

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
  // updateTask's schedule uses, so the two can't disagree about what "due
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
      description: details.description?.trim() || null,
      dueDatetime,
      dueHasTime: dueDatetime && details.dueTime ? 1 : 0,
      dueAsap: !dueDatetime && details.asap ? 1 : 0,
      isStarred: details.starred ? 1 : 0,
      rrule: dueDatetime ? (details.rrule ?? null) : null,
      ...reminder,
    })
    .returning({ id: tasks.id });

  if (details.tagIds?.length) {
    await replaceTaskTags(created.id, userId, details.tagIds);
  }

  await logTaskEvents(userId, [created.id], 'created', actor);
  return created.id;
}

/**
 * Create many tasks at once from a pasted list.
 *
 * Items arrive already parsed and ordered, each with a depth and an optional
 * deadline, because the caller has shown the user a preview of exactly this
 * and the two must not disagree. A depth-1 item attaches to the most recent
 * depth-0 one; an indented first line has no parent to attach to and is
 * promoted rather than rejected.
 */
export async function createTasksBulk(
  userId: number,
  tz: string,
  boardId: number,
  items: { title: string; depth: number; dueDate: string | null }[],
  actor: TaskActor
): Promise<number> {
  const [board] = await db
    .select({ id: taskBoards.id })
    .from(taskBoards)
    .where(and(eq(taskBoards.id, boardId), eq(taskBoards.userId, userId)))
    .limit(1);
  if (!board) throw new Error('List not found');

  const clean = items
    .map((i) => ({ ...i, title: i.title.trim() }))
    .filter((i) => i.title.length > 0);
  if (clean.length === 0) return 0;

  const [{ minOrder }] = await db
    .select({ minOrder: sql<number>`coalesce(min(${tasks.orderIndex}), 0)` })
    .from(tasks)
    .where(
      and(eq(tasks.userId, userId), eq(tasks.boardId, boardId), isNull(tasks.parentId))
    );

  let topOrder = minOrder - clean.length;
  let lastTopId: number | null = null;
  let childOrder = 0;
  const created: number[] = [];

  for (const item of clean) {
    const parentId: number | null = item.depth > 0 ? lastTopId : null;
    const isChild: boolean = parentId !== null;

    const dueDatetime = item.dueDate
      ? browserDatetimeToServerDbString(`${item.dueDate}T${END_OF_DAY}`, tz)
      : null;

    // Annotated because lastTopId is assigned from this result and also feeds
    // the row being inserted, which TypeScript reads as circular otherwise.
    const inserted: { id: number }[] = await db
      .insert(tasks)
      .values({
        userId,
        boardId,
        parentId,
        depth: isChild ? 1 : 0,
        orderIndex: isChild ? childOrder++ : topOrder++,
        title: item.title,
        dueDatetime,
        dueHasTime: 0,
      })
      .returning({ id: tasks.id });

    if (!isChild) {
      lastTopId = inserted[0].id;
      childOrder = 0;
    }
    created.push(inserted[0].id);
  }

  await logTaskEvents(userId, created, 'created', actor);
  return created.length;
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
  actor: TaskActor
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
    completed
  );
  // Before rolling on, so the log has the deadline that was met.
  const changed = changing.map((r) => r.id);
  await logTaskEvents(userId, changed, completed ? 'completed' : 'uncompleted', actor);

  // A recurring task doesn't stay done — the completion is recorded, then the
  // task moves to its next deadline. This is why task_completions exists: the
  // row's own completedAt is about to be cleared again.
  const rolled = completed
    ? await rollForward(id, userId, candidateIds, tz)
    : null;

  return { changed, rolled };
}

/**
 * Force a specific set of tasks to a completion state. This is what Undo calls,
 * with the ids the original toggle reported changing.
 */
export async function setTasksCompletion(
  userId: number,
  ids: number[],
  completed: boolean,
  rolled: RolledForward | null,
  actor: TaskActor
): Promise<void> {
  // Undoing a completion that rolled the task forward has to put the deadline
  // and the counter back too, or "undo" would quietly leave it a week ahead.
  if (rolled) {
    await db
      .update(tasks)
      .set({
        dueDatetime: rolled.previousDue,
        counterValue: rolled.previousCounter,
        remindAt: rolled.previousRemindAt,
      })
      .where(and(eq(tasks.id, rolled.taskId), eq(tasks.userId, userId)));
  }

  if (ids.length === 0) return;

  const rows = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      counterValue: tasks.counterValue,
      dueDatetime: tasks.dueDatetime,
      dueAsap: tasks.dueAsap,
    })
    .from(tasks)
    .where(and(inArray(tasks.id, ids), eq(tasks.userId, userId)));
  if (rows.length === 0) return;

  await applyCompletion(
    userId,
    rows.map((r) => ({
      id: r.id,
      title: displayTitle(r.title, r.counterValue),
      dueDatetime: r.dueDatetime,
      dueAsap: r.dueAsap,
    })),
    completed
  );
  await logTaskEvents(userId, rows.map((r) => r.id), completed ? 'completed' : 'uncompleted', actor);
}

/**
 * Write the completion state and keep the history table in step.
 *
 * Ticking appends to task_completions; unticking removes the most recent row
 * for that task, so an undo doesn't leave a phantom completion for the stats
 * page to count.
 */
async function applyCompletion(
  userId: number,
  rows: { id: number; title: string; dueDatetime: string | null; dueAsap: number }[],
  completed: boolean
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
}

/**
 * The subtree rooted at `id` with each row's depth and parent, root included.
 * Used by planMove, which has to re-depth descendants and reject a move
 * that would push any of them past MAX_TASK_DEPTH.
 */
async function subtreeRows(
  id: number,
  userId: number
): Promise<{ id: number; parentId: number | null; depth: number }[]> {
  return db.all<{ id: number; parentId: number | null; depth: number }>(sql`
    WITH RECURSIVE sub(id) AS (
      SELECT id FROM tasks WHERE id = ${id} AND user_id = ${userId}
      UNION ALL
      SELECT t.id FROM tasks t JOIN sub ON t.parent_id = sub.id
    )
    SELECT t.id AS id, t.parent_id AS parentId, t.depth AS depth
    FROM tasks t JOIN sub ON t.id = sub.id
  `);
}

/**
 * Where a drag drops a task. `siblingIds` is the caller's desired order for
 * the destination parent's children, moved task included. Sending the whole
 * order rather than an index keeps the server from having to guess where a
 * fractional position lands, and makes the write idempotent if the same drag
 * is committed twice.
 */
export interface MoveTarget {
  boardId: number;
  parentId: number | null;
  siblingIds: number[];
}

async function ownsBoard(userId: number, boardId: number): Promise<boolean> {
  const [board] = await db
    .select({ id: taskBoards.id })
    .from(taskBoards)
    .where(and(eq(taskBoards.id, boardId), eq(taskBoards.userId, userId)))
    .limit(1);
  return Boolean(board);
}

/**
 * Checks a move — reparent, change lists, reorder, or all three at once — and
 * works out each moved row's new board, depth and parent, without writing.
 */
async function planMove(userId: number, id: number, target: MoveTarget) {
  const { boardId, parentId } = target;
  if (!(await ownsBoard(userId, boardId))) throw new Error('List not found');

  const subtree = await subtreeRows(id, userId);
  if (subtree.length === 0) throw new Error('Task not found');

  const moved = subtree.find((r) => r.id === id)!;
  const subtreeIds = new Set(subtree.map((r) => r.id));

  let newDepth = 0;
  if (parentId != null) {
    // Dropping a task inside its own subtree would orphan the whole branch.
    if (subtreeIds.has(parentId)) throw new Error('A task cannot be nested inside itself');

    const [parent] = await db
      .select({ depth: tasks.depth, boardId: tasks.boardId })
      .from(tasks)
      .where(and(eq(tasks.id, parentId), eq(tasks.userId, userId)))
      .limit(1);
    if (!parent) throw new Error('Parent task not found');
    if (parent.boardId !== boardId) throw new Error('Parent task is on another list');
    newDepth = parent.depth + 1;
  }

  // The deepest descendant has to fit too, not just the task being dragged.
  const height = Math.max(...subtree.map((r) => r.depth)) - moved.depth;
  if (newDepth + height > MAX_TASK_DEPTH) {
    throw new Error('That would nest subtasks deeper than allowed');
  }

  const shift = newDepth - moved.depth;
  return subtree.map((row) => ({
    id: row.id,
    set: { boardId, depth: row.depth + shift, ...(row.id === id ? { parentId } : {}) },
  }));
}

/** Writes a move planMove checked, then the destination's sibling order. */
async function applyMove(
  userId: number,
  target: MoveTarget,
  rows: Awaited<ReturnType<typeof planMove>>
): Promise<void> {
  const { boardId, parentId, siblingIds } = target;
  for (const row of rows) {
    await db
      .update(tasks)
      .set(row.set)
      .where(and(eq(tasks.id, row.id), eq(tasks.userId, userId)));
  }

  // Rewrite the destination's sibling order. Ids that aren't the user's, or
  // that no longer sit under this parent, are dropped rather than trusted.
  const validSiblings = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.userId, userId),
        eq(tasks.boardId, boardId),
        parentId == null ? isNull(tasks.parentId) : eq(tasks.parentId, parentId)
      )
    );
  const allowed = new Set(validSiblings.map((r) => r.id));

  let index = 0;
  for (const siblingId of siblingIds) {
    if (!allowed.has(siblingId)) continue;
    await db
      .update(tasks)
      .set({ orderIndex: index })
      .where(and(eq(tasks.id, siblingId), eq(tasks.userId, userId)));
    index += 1;
  }
}

/** Move a task and everything under it to the top of another board. The caller checks the board. */
async function moveSubtreeToBoard(userId: number, id: number, boardId: number): Promise<void> {
  const ids = await subtreeIds(id, userId);

  // The subtree keeps its internal shape; only the root rejoins the top level
  // of its new board, above whatever is already there.
  const [{ minOrder }] = await db
    .select({ minOrder: sql<number>`coalesce(min(${tasks.orderIndex}), 0)` })
    .from(tasks)
    .where(
      and(eq(tasks.userId, userId), eq(tasks.boardId, boardId), isNull(tasks.parentId))
    );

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
 * Replace a task's tags.
 *
 * The join table keys on tag id, so this is a plain delete-and-reinsert — no
 * cascading of names the way events.tag needs. Tag ids that aren't the
 * caller's are dropped rather than trusted.
 */
async function replaceTaskTags(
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

/** A deadline and reminder as typed, wall-clock in the viewer's timezone. */
export interface ScheduleInput {
  /** "YYYY-MM-DD", or null to clear the deadline. */
  dueDate: string | null;
  /** "HH:MM", or null for a deadline that names only a day. */
  dueTime: string | null;
  remindOffsetMinutes: number | null;
  remindOffsetDays: number | null;
  /** "HH:MM", paired with remindOffsetDays. */
  remindTimeOfDay: string | null;
  /** Due as soon as possible. Replaces any date. */
  asap?: boolean;
}

/**
 * The columns for a deadline and reminder.
 *
 * Everything arrives as wall-clock values in the viewer's timezone, the way
 * they were typed, and is converted to the app's Pacific strings here — the
 * same round trip event times make.
 *
 * `remindAt` is materialised rather than derived on read. It keeps the
 * eventual reminder scheduler to a plain indexed comparison instead of
 * per-row arithmetic, and it lets the UI show the literal outcome ("Reminds
 * Tue, Sep 2 at 6:00 PM") rather than an offset the reader has to apply.
 */
function scheduleColumns(tz: string, input: ScheduleInput) {
  if (input.asap || !input.dueDate) {
    // No deadline means no reminder — an offset from nothing has no meaning.
    return {
      dueDatetime: null,
      dueHasTime: 0,
      dueAsap: input.asap ? 1 : 0,
      remindAt: null,
      remindOffsetMinutes: null,
      remindOffsetDays: null,
      remindTimeOfDay: null,
    };
  }

  // A day-only deadline is stored at the end of that day, so it still sorts
  // and compares against timed ones without special-casing.
  const dueDatetime = browserDatetimeToServerDbString(
    `${input.dueDate}T${input.dueTime ?? END_OF_DAY}`,
    tz
  );
  return {
    dueDatetime,
    dueHasTime: input.dueTime ? 1 : 0,
    dueAsap: 0,
    ...resolveReminder(input.dueDate, dueDatetime, input, tz),
  };
}

/** Changes to a task. Absent fields are left alone. */
export interface TaskPatch {
  title?: string;
  description?: string | null;
  starred?: boolean;
  tagIds?: number[];
  /** Moves it and its subtasks to the top of another board. */
  boardId?: number;
  /** Reparents or reorders it, the way a drag does. */
  move?: MoveTarget;
  schedule?: ScheduleInput;
  /**
   * Recurrence is rolling: one row that advances, not a run of rows generated
   * up front, so there is no "this occurrence or the whole series?" question.
   * A repeat needs a deadline to advance from. `counterStart` null keeps the
   * current number.
   */
  recurrence?: { rrule: string | null; counterStart: number | null; counterEnd: number | null };
}

/**
 * Applies `patch` to a task, logging one `updated` event for it (and for any
 * subtask a move took along) when its title, due, board or tags changed.
 * Every check (board, parent, depth, reminder, repeat) runs before the first
 * write, so a refused patch changes nothing.
 */
export async function updateTask(userId: number, tz: string, id: number, patch: TaskPatch, actor: TaskActor): Promise<void> {
  const [task] = await db
    .select({ dueDatetime: tasks.dueDatetime, rrule: tasks.rrule, counterValue: tasks.counterValue })
    .from(tasks)
    .where(and(eq(tasks.id, id), eq(tasks.userId, userId)))
    .limit(1);
  if (!task) throw new Error('Task not found');

  const fields: { title?: string; description?: string | null; isStarred?: number } = {};
  if (patch.title !== undefined) {
    const trimmed = patch.title.trim();
    if (!trimmed) throw new Error('Task title is required');
    fields.title = trimmed;
  }
  if (patch.description !== undefined) fields.description = patch.description?.trim() || null;
  if (patch.starred !== undefined) fields.isStarred = patch.starred ? 1 : 0;

  const { schedule, recurrence } = patch;
  const rrule = recurrence ? recurrence.rrule : task.rrule;
  if (schedule?.asap && rrule) throw new Error('A repeating task needs a date, not ASAP');
  const hasDue = schedule ? Boolean(!schedule.asap && schedule.dueDate) : Boolean(task.dueDatetime);
  if (recurrence?.rrule && !hasDue) throw new Error('Give the task a deadline before it can repeat');
  if (patch.boardId !== undefined && !(await ownsBoard(userId, patch.boardId))) throw new Error('Board not found');
  const moves = patch.move ? await planMove(userId, id, patch.move) : null;
  const scheduled = schedule ? scheduleColumns(tz, schedule) : null;

  const before = await taskEventSnapshots(userId, await subtreeIds(id, userId));

  if (Object.keys(fields).length > 0) {
    await db.update(tasks).set(fields).where(and(eq(tasks.id, id), eq(tasks.userId, userId)));
  }
  if (patch.tagIds) await replaceTaskTags(id, userId, patch.tagIds);
  if (patch.boardId !== undefined) await moveSubtreeToBoard(userId, id, patch.boardId);
  if (patch.move && moves) await applyMove(userId, patch.move, moves);
  if (scheduled) await db.update(tasks).set(scheduled).where(and(eq(tasks.id, id), eq(tasks.userId, userId)));
  if (recurrence) {
    await db
      .update(tasks)
      .set({
        rrule: recurrence.rrule,
        // Clearing the repeat clears the numbering with it; a counter that no
        // longer counts anything would just be a stray number in the title.
        counterValue: recurrence.rrule ? (recurrence.counterStart ?? task.counterValue ?? null) : null,
        counterEnd: recurrence.rrule ? recurrence.counterEnd : null,
      })
      .where(and(eq(tasks.id, id), eq(tasks.userId, userId)));
  }

  await logTaskUpdates(userId, before, actor);
}
