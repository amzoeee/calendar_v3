'use server';

import { db } from '@/db';
import { taskBoards, tasks, users } from '@/db/schema';
import { eq, and, sql, isNull, isNotNull, inArray } from 'drizzle-orm';
import { requireAuth } from '@/lib/auth';
import { dateToServerDbString, browserDatetimeToServerDbString } from '@/lib/timezone';
import { getViewerTimeZone } from '@/lib/server-timezone';
import { computeRemindAt, END_OF_DAY, displayTitle } from '@/lib/taskSchedule';
import { expandRrule } from '@/lib/recurring';
import { MAX_TASK_DEPTH, type NewTaskDetails, type Priority, type SortMode } from '@/lib/tasks';
import { track } from '@/lib/usage';
import { revalidatePath } from 'next/cache';
import { getNewTasksPublic } from './queries';
import {
  applyCompletion,
  createTask,
  deleteTask,
  deleteTaskRows,
  EMPTY_SNAPSHOT,
  insertTaskSnapshot,
  moveTaskToBoard,
  replaceTaskTags,
  resolveReminder,
  rollForward,
  setTaskCompleted,
  setTaskPublic,
  snapshotTaskRows,
  subtreeIds,
  tasksChanged,
  type RolledForward,
  type TaskSnapshot,
} from './core';
import { logTaskEvents } from './events';

export type { RolledForward, TaskSnapshot } from './core';

const VALID_SORT_MODES: SortMode[] = ['manual', 'alpha', 'created', 'remind', 'deadline'];

function refresh(userId: number) {
  return tasksChanged(userId);
}

// "Now" as a Pacific wall-clock string, the same convention events use.
function now(): string {
  return dateToServerDbString(new Date());
}

// ==========================================
// Boards
// ==========================================

export async function createBoardAction(name: string): Promise<number> {
  const session = await requireAuth();
  track(session.userId, 'board.create');
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Board name is required');

  const [{ maxOrder }] = await db
    .select({ maxOrder: sql<number>`coalesce(max(${taskBoards.orderIndex}), 0)` })
    .from(taskBoards)
    .where(eq(taskBoards.userId, session.userId));

  const [created] = await db
    .insert(taskBoards)
    .values({ name: trimmed, orderIndex: maxOrder + 1, userId: session.userId })
    .returning({ id: taskBoards.id });

  await refresh(session.userId);
  return created.id;
}

/**
 * Reorder the rail. Sent as the complete list of the user's board ids in
 * their new order; ids that aren't theirs are refused rather than skipped, so
 * a partial list can't silently renumber the rest.
 */
export async function reorderBoardsAction(orderedIds: number[]): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'board.reorder');

  const owned = await db
    .select({ id: taskBoards.id })
    .from(taskBoards)
    .where(eq(taskBoards.userId, session.userId));

  const ownedIds = new Set(owned.map((b) => b.id));
  if (orderedIds.length !== ownedIds.size || orderedIds.some((id) => !ownedIds.has(id))) {
    throw new Error('Board order must list every board exactly once');
  }

  for (let index = 0; index < orderedIds.length; index++) {
    await db
      .update(taskBoards)
      .set({ orderIndex: index + 1 })
      .where(and(eq(taskBoards.id, orderedIds[index]), eq(taskBoards.userId, session.userId)));
  }

  await refresh(session.userId);
}

/** Make `id` the board that All tasks and Starred add to. At most one per user. */
export async function setDefaultBoardAction(id: number): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'board.default');

  const [board] = await db
    .select({ id: taskBoards.id })
    .from(taskBoards)
    .where(and(eq(taskBoards.id, id), eq(taskBoards.userId, session.userId)))
    .limit(1);
  if (!board) throw new Error('Board not found');

  await db
    .update(taskBoards)
    .set({ isDefault: 0 })
    .where(eq(taskBoards.userId, session.userId));
  await db.update(taskBoards).set({ isDefault: 1 }).where(eq(taskBoards.id, id));

  await refresh(session.userId);
}

export async function renameBoardAction(id: number, name: string): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'board.rename');
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Board name is required');

  await db
    .update(taskBoards)
    .set({ name: trimmed })
    .where(and(eq(taskBoards.id, id), eq(taskBoards.userId, session.userId)));

  await refresh(session.userId);
}

export async function setBoardSortAction(id: number, sortMode: string): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'board.sort');
  if (!VALID_SORT_MODES.includes(sortMode as SortMode)) {
    throw new Error(`Unknown sort mode '${sortMode}'`);
  }

  await db
    .update(taskBoards)
    .set({ sortMode })
    .where(and(eq(taskBoards.id, id), eq(taskBoards.userId, session.userId)));

  await refresh(session.userId);
}

/**
 * Delete a board. Its tasks either move to another board or are deleted with
 * it — the caller decides, since silently destroying tasks would be worse than
 * either option.
 */
export interface BoardSnapshot {
  board: typeof taskBoards.$inferSelect;
  // Set when the tasks were moved rather than deleted.
  movedTaskIds: number[];
  tasks: TaskSnapshot;
}

export async function deleteBoardAction(
  id: number,
  moveTasksToBoardId: number | null
): Promise<BoardSnapshot> {
  const session = await requireAuth();
  track(session.userId, 'board.delete');

  const boards = await db
    .select({ id: taskBoards.id })
    .from(taskBoards)
    .where(eq(taskBoards.userId, session.userId));

  if (boards.length <= 1) throw new Error('Your last board cannot be deleted');
  if (!boards.some((b) => b.id === id)) throw new Error('Board not found');

  const [board] = await db.select().from(taskBoards).where(eq(taskBoards.id, id));
  let movedTaskIds: number[] = [];
  let snapshot = EMPTY_SNAPSHOT;

  if (moveTasksToBoardId != null) {
    if (!boards.some((b) => b.id === moveTasksToBoardId)) {
      throw new Error('Destination board not found');
    }
    movedTaskIds = (
      await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.boardId, id), eq(tasks.userId, session.userId)))
    ).map((t) => t.id);
    await db
      .update(tasks)
      .set({ boardId: moveTasksToBoardId })
      .where(and(eq(tasks.boardId, id), eq(tasks.userId, session.userId)));
  } else {
    const doomed = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.boardId, id), eq(tasks.userId, session.userId)));
    const ids = doomed.map((t) => t.id);
    snapshot = await snapshotTaskRows(ids, session.userId);
    await deleteTaskRows(ids, session.userId, 'web');
  }

  await db
    .delete(taskBoards)
    .where(and(eq(taskBoards.id, id), eq(taskBoards.userId, session.userId)));

  await refresh(session.userId);
  return { board, movedTaskIds, tasks: snapshot };
}

/** Recreates a deleted list, then moves or reinserts its tasks. */
export async function restoreBoardAction(snapshot: BoardSnapshot): Promise<{ error?: string }> {
  const session = await requireAuth();
  track(session.userId, 'undo.board');

  // Only one default list: if another took over, this one comes back plain.
  const [otherDefault] = await db
    .select({ id: taskBoards.id })
    .from(taskBoards)
    .where(and(eq(taskBoards.userId, session.userId), eq(taskBoards.isDefault, 1)));
  await db
    .insert(taskBoards)
    .values({
      ...snapshot.board,
      userId: session.userId,
      isDefault: otherDefault ? 0 : snapshot.board.isDefault,
    })
    .onConflictDoNothing();

  if (snapshot.movedTaskIds.length) {
    await db
      .update(tasks)
      .set({ boardId: snapshot.board.id })
      .where(and(eq(tasks.userId, session.userId), inArray(tasks.id, snapshot.movedTaskIds)));
  }
  const res = await insertTaskSnapshot(snapshot.tasks, session.userId, 'web');

  await refresh(session.userId);
  return res;
}

// ==========================================
// Tasks
// ==========================================

export async function restoreTasksAction(snapshot: TaskSnapshot): Promise<{ error?: string }> {
  const session = await requireAuth();
  track(session.userId, 'undo.task');
  const res = await insertTaskSnapshot(snapshot, session.userId, 'web');
  await refresh(session.userId);
  return res;
}


export async function createTaskAction(
  boardId: number,
  title: string,
  parentId: number | null = null,
  details: NewTaskDetails = {}
): Promise<number> {
  const session = await requireAuth();
  track(session.userId, 'task.create');
  const isPublic = details.isPublic ?? (await getNewTasksPublic(session.userId));
  return createTask(session.userId, await getViewerTimeZone(), boardId, title, parentId, { ...details, isPublic }, 'web');
}

/** Move a rolling task on without recording it as done. */
export async function skipOccurrenceAction(taskId: number): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.skip');
  const subtree = await subtreeIds(taskId, session.userId);
  if (subtree.length === 0) throw new Error('Task not found');
  await rollForward(taskId, session.userId, subtree, await getViewerTimeZone());
  await refresh(session.userId);
}

/**
 * Move a deadline, carrying the reminder with it.
 *
 * The reminder is stored as an offset precisely so this is possible: the
 * materialised `remindAt` is re-derived from the new deadline rather than left
 * pointing at the old one.
 */
async function applyDeadline(
  taskId: number,
  userId: number,
  dueDatetime: string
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

  await db
    .update(tasks)
    .set({
      dueDatetime,
      remindAt: computeRemindAt(
        dueDatetime,
        task.remindOffsetMinutes,
        task.remindOffsetDays,
        task.remindTimeOfDay,
        await getViewerTimeZone()
      ),
    })
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)));
}

/**
 * Push a repeating task's deadline on by one cycle, keeping the occurrence.
 *
 * Deliberately not the same thing as skipping. Skip means "not doing this
 * one": it advances the deadline *and* the counter, and the occurrence is
 * gone. Postpone means "doing it, later" — same occurrence, same number, later
 * date. The rest of the series follows on its own, since a rolling task's next
 * deadline is computed from its current one.
 *
 * Exactly one step, so the button's label ("+1 week") is the literal truth.
 * A task three weeks overdue lands a week after the deadline it already
 * missed, not next week; pressing it again steps again. Deciding otherwise
 * here would mean the label and the result disagreed.
 */
export async function postponeOccurrenceAction(
  taskId: number
): Promise<{ previousDue: string; due: string } | null> {
  const session = await requireAuth();
  track(session.userId, 'task.postpone');

  const [task] = await db
    .select({ dueDatetime: tasks.dueDatetime, rrule: tasks.rrule })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, session.userId)))
    .limit(1);
  if (!task) throw new Error('Task not found');
  if (!task.rrule || !task.dueDatetime) return null;

  // One step needs the current deadline and the one after it. A couple spare,
  // because a rule can name the same instant twice.
  const currentDue = task.dueDatetime;
  const next = expandRrule(currentDue, currentDue, task.rrule, 4)
    .map(([start]) => start)
    .find((start) => start > currentDue);
  // A finite rule (COUNT, UNTIL) can have nothing left to move to.
  if (!next) return null;

  await applyDeadline(taskId, session.userId, next);
  await refresh(session.userId);
  return { previousDue: currentDue, due: next };
}

/** A stored wall-clock deadline, "YYYY-MM-DD HH:MM:SS". */
const DB_DATETIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * Put a deadline back to a value the client was just handed, so undoing a
 * postpone doesn't have to step backwards through an RRULE — which, for
 * monthly rules with their end-of-month clamp, isn't reliably invertible.
 */
export async function restoreTaskDeadlineAction(
  taskId: number,
  dueDatetime: string
): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.restore_deadline');
  if (!DB_DATETIME.test(dueDatetime)) throw new Error('Invalid deadline');
  await applyDeadline(taskId, session.userId, dueDatetime);
  await refresh(session.userId);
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
export async function createTasksBulkAction(
  boardId: number,
  items: { title: string; depth: number; dueDate: string | null }[]
): Promise<number> {
  const session = await requireAuth();
  track(session.userId, 'task.bulk_create');

  const [board] = await db
    .select({ id: taskBoards.id })
    .from(taskBoards)
    .where(and(eq(taskBoards.id, boardId), eq(taskBoards.userId, session.userId)))
    .limit(1);
  if (!board) throw new Error('List not found');

  const clean = items
    .map((i) => ({ ...i, title: i.title.trim() }))
    .filter((i) => i.title.length > 0);
  if (clean.length === 0) return 0;

  const tz = await getViewerTimeZone();
  const isPublic = (await getNewTasksPublic(session.userId)) ? 1 : 0;

  const [{ minOrder }] = await db
    .select({ minOrder: sql<number>`coalesce(min(${tasks.orderIndex}), 0)` })
    .from(tasks)
    .where(
      and(eq(tasks.userId, session.userId), eq(tasks.boardId, boardId), isNull(tasks.parentId))
    );

  let topOrder = minOrder - clean.length;
  let lastTopId: number | null = null;
  let childOrder = 0;
  const createdIds: number[] = [];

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
        userId: session.userId,
        boardId,
        parentId,
        depth: isChild ? 1 : 0,
        orderIndex: isChild ? childOrder++ : topOrder++,
        title: item.title,
        dueDatetime,
        dueHasTime: 0,
        isPublic,
      })
      .returning({ id: tasks.id });

    if (!isChild) {
      lastTopId = inserted[0].id;
      childOrder = 0;
    }
    createdIds.push(inserted[0].id);
  }

  await logTaskEvents(session.userId, createdIds, 'created', 'web');
  await refresh(session.userId);
  return createdIds.length;
}

export async function updateTaskAction(
  id: number,
  fields: { title?: string; description?: string | null }
): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.edit');

  const patch: { title?: string; description?: string | null } = {};
  if (fields.title !== undefined) {
    const trimmed = fields.title.trim();
    if (!trimmed) throw new Error('Task title is required');
    patch.title = trimmed;
  }
  if (fields.description !== undefined) {
    patch.description = fields.description?.trim() || null;
  }
  if (Object.keys(patch).length === 0) return;

  await db
    .update(tasks)
    .set(patch)
    .where(and(eq(tasks.id, id), eq(tasks.userId, session.userId)));

  await refresh(session.userId);
}

export async function setTaskStarredAction(id: number, starred: boolean): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.star');
  await db
    .update(tasks)
    .set({ isStarred: starred ? 1 : 0 })
    .where(and(eq(tasks.id, id), eq(tasks.userId, session.userId)));
  await refresh(session.userId);
}

/**
 * Turn a task's reminder on now, or dismiss it.
 *
 * Writes `remindAt` directly, overriding whatever the offset produced. The
 * offset itself is kept, so a repeating task's next occurrence goes back to
 * its usual reminder when it rolls forward.
 */
export async function setTaskReminderActiveAction(id: number, active: boolean): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.reminder_toggle');
  await db
    .update(tasks)
    .set({ remindAt: active ? now() : null })
    .where(and(eq(tasks.id, id), eq(tasks.userId, session.userId)));
  await refresh(session.userId);
}

/** Tick or untick a task, optionally with its subtree; see setTaskCompleted. */
export async function toggleTaskCompletionAction(
  id: number,
  completed: boolean,
  cascade: boolean
): Promise<{ changed: number[]; rolled: RolledForward | null }> {
  const session = await requireAuth();
  track(session.userId, 'task.complete');
  return setTaskCompleted(session.userId, await getViewerTimeZone(), id, completed, cascade, 'web');
}

/**
 * Force a specific set of tasks to a completion state. This is what Undo calls,
 * with the ids the original toggle reported changing.
 */
export async function setTaskCompletionAction(
  ids: number[],
  completed: boolean,
  rolled: RolledForward | null = null
): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.complete');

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
      .where(and(eq(tasks.id, rolled.taskId), eq(tasks.userId, session.userId)));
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
    .where(and(inArray(tasks.id, ids), eq(tasks.userId, session.userId)));
  if (rows.length === 0) return;

  await applyCompletion(
    session.userId,
    rows.map((r) => ({
      id: r.id,
      title: displayTitle(r.title, r.counterValue),
      dueDatetime: r.dueDatetime,
      dueAsap: r.dueAsap,
    })),
    completed,
    'web'
  );
  await refresh(session.userId);
}

export async function deleteTaskAction(id: number): Promise<TaskSnapshot> {
  const session = await requireAuth();
  track(session.userId, 'task.delete');
  return deleteTask(session.userId, id, 'web');
}

/**
 * The subtree rooted at `id` with each row's depth and parent, root included.
 * Used by moveTaskAction, which has to re-depth descendants and reject a move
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
 * Move a task — reparent it, move it between lists, reorder it among its
 * siblings, or all three at once. This is what a drag commits, and what the
 * keyboard reorder shortcuts call.
 *
 * `siblingIds` is the caller's desired order for the destination parent's
 * children, moved task included. Sending the whole order rather than an index
 * keeps the server from having to guess where a fractional position lands, and
 * makes the write idempotent if the same drag is committed twice.
 */
export async function moveTaskAction(
  id: number,
  target: { boardId: number; parentId: number | null; siblingIds: number[] }
): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.move');
  const { boardId, parentId, siblingIds } = target;

  const [board] = await db
    .select({ id: taskBoards.id })
    .from(taskBoards)
    .where(and(eq(taskBoards.id, boardId), eq(taskBoards.userId, session.userId)))
    .limit(1);
  if (!board) throw new Error('List not found');

  const subtree = await subtreeRows(id, session.userId);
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
      .where(and(eq(tasks.id, parentId), eq(tasks.userId, session.userId)))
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
  for (const row of subtree) {
    const patch: { boardId: number; depth: number; parentId?: number | null } = {
      boardId,
      depth: row.depth + shift,
    };
    if (row.id === id) patch.parentId = parentId;
    await db
      .update(tasks)
      .set(patch)
      .where(and(eq(tasks.id, row.id), eq(tasks.userId, session.userId)));
  }

  // Rewrite the destination's sibling order. Ids that aren't the user's, or
  // that no longer sit under this parent, are dropped rather than trusted.
  const validSiblings = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.userId, session.userId),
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
      .where(and(eq(tasks.id, siblingId), eq(tasks.userId, session.userId)));
    index += 1;
  }

  await refresh(session.userId);
}

export async function setTaskPriorityAction(id: number, priority: Priority): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.priority');
  if (![0, 1, 2, 3].includes(priority)) throw new Error('Unknown priority');
  await db
    .update(tasks)
    .set({ priority })
    .where(and(eq(tasks.id, id), eq(tasks.userId, session.userId)));
  await refresh(session.userId);
}

export async function setTaskPublicAction(id: number, isPublic: boolean): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.visibility');
  if (!(await setTaskPublic(session.userId, id, isPublic))) throw new Error('Task not found');
}

/** The Settings toggle: whether tasks added in the web app start public. */
export async function setNewTasksPublicAction(isPublic: boolean): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.default_visibility');
  await db
    .update(users)
    .set({ newTasksPublic: isPublic ? 1 : 0 })
    .where(eq(users.id, session.userId));
  revalidatePath('/tasks', 'layout');
}

export async function setTaskTagsAction(taskId: number, tagIds: number[]): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.tags');

  const [task] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, session.userId)))
    .limit(1);
  if (!task) throw new Error('Task not found');

  await replaceTaskTags(taskId, session.userId, tagIds);
  await refresh(session.userId);
}

/**
 * Set (or clear) a task's deadline and reminder.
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
export async function setTaskScheduleAction(
  taskId: number,
  input: {
    /** "YYYY-MM-DD" as the viewer typed it, or null to clear the deadline. */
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
): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.schedule');

  const [task] = await db
    .select({ id: tasks.id, rrule: tasks.rrule })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, session.userId)))
    .limit(1);
  if (!task) throw new Error('Task not found');
  if (input.asap && task.rrule) throw new Error('A repeating task needs a date, not ASAP');

  if (input.asap || !input.dueDate) {
    // No deadline means no reminder — an offset from nothing has no meaning.
    await db
      .update(tasks)
      .set({
        dueDatetime: null,
        dueHasTime: 0,
        dueAsap: input.asap ? 1 : 0,
        remindAt: null,
        remindOffsetMinutes: null,
        remindOffsetDays: null,
        remindTimeOfDay: null,
      })
      .where(and(eq(tasks.id, taskId), eq(tasks.userId, session.userId)));
    await refresh(session.userId);
    return;
  }

  const tz = await getViewerTimeZone();
  const hasTime = Boolean(input.dueTime);

  // A day-only deadline is stored at the end of that day, so it still sorts
  // and compares against timed ones without special-casing.
  const dueDatetime = browserDatetimeToServerDbString(
    `${input.dueDate}T${input.dueTime ?? END_OF_DAY}`,
    tz
  );

  await db
    .update(tasks)
    .set({
      dueDatetime,
      dueHasTime: hasTime ? 1 : 0,
      dueAsap: 0,
      ...resolveReminder(input.dueDate, dueDatetime, input, tz),
    })
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, session.userId)));

  await refresh(session.userId);
}

/**
 * Set (or clear) a task's repeat rule and its optional numbering.
 *
 * Recurrence is rolling: one row that advances, not a run of rows generated up
 * front. That means editing it is unambiguous — there is no "this occurrence
 * or the whole series?" question, because there is only ever one row.
 *
 * A repeat needs a deadline to advance from, so setting one without a deadline
 * is refused rather than silently stored and ignored.
 */
export async function setTaskRecurrenceAction(
  taskId: number,
  rrule: string | null,
  counterStart: number | null,
  counterEnd: number | null
): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.recurrence');

  const [task] = await db
    .select({ dueDatetime: tasks.dueDatetime, counterValue: tasks.counterValue })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, session.userId)))
    .limit(1);
  if (!task) throw new Error('Task not found');
  if (rrule && !task.dueDatetime) throw new Error('Give the task a deadline before it can repeat');

  await db
    .update(tasks)
    .set({
      rrule,
      // Clearing the repeat clears the numbering with it; a counter that no
      // longer counts anything would just be a stray number in the title.
      counterValue: rrule ? (counterStart ?? task.counterValue ?? null) : null,
      counterEnd: rrule ? counterEnd : null,
    })
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, session.userId)));

  await refresh(session.userId);
}

/** Move a task and everything under it to another board. */
export async function moveTaskToBoardAction(id: number, boardId: number): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.move_board');
  await moveTaskToBoard(session.userId, id, boardId);
  await refresh(session.userId);
}

/** Clear out a board's finished tasks. Their history survives in task_events. */
export async function deleteCompletedTasksAction(boardId: number | null): Promise<TaskSnapshot> {
  const session = await requireAuth();
  track(session.userId, 'task.delete_completed');

  const scope = boardId == null
    ? and(eq(tasks.userId, session.userId), isNotNull(tasks.completedAt))
    : and(
        eq(tasks.userId, session.userId),
        eq(tasks.boardId, boardId),
        isNotNull(tasks.completedAt)
      );

  const done = await db.select({ id: tasks.id }).from(tasks).where(scope);
  const ids = done.map((t) => t.id);
  if (ids.length === 0) return EMPTY_SNAPSHOT;

  // Subtasks of a completed parent go too, even if they were left open.
  const all = new Set<number>();
  for (const id of ids) {
    for (const sub of await subtreeIds(id, session.userId)) all.add(sub);
  }
  const allIds = [...all];

  const snapshot = await snapshotTaskRows(allIds, session.userId);
  await deleteTaskRows(allIds, session.userId, 'web');

  await refresh(session.userId);
  return snapshot;
}
