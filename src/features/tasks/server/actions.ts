'use server';

import { db } from '@/db';
import { taskBoards, tasks } from '@/db/schema';
import { eq, and, sql, isNotNull, inArray } from 'drizzle-orm';
import { requireAuth } from '@/lib/auth';
import { revalidatePath } from 'next/cache';
import { dateToServerDbString } from '@/lib/timezone';
import { getViewerTimeZone } from '@/lib/server-timezone';
import { expandRrule } from '@/lib/recurring';
import { type NewTaskDetails, type SortMode } from '@/lib/tasks';
import { track } from '@/lib/usage';
import {
  createTask,
  createTasksBulk,
  deleteTask,
  deleteTasks,
  EMPTY_SNAPSHOT,
  restoreTasks,
  setDeadline,
  setTaskCompleted,
  setTasksCompletion,
  skipOccurrence,
  subtreeIds,
  updateTask,
  type MoveTarget,
  type RolledForward,
  type ScheduleInput,
  type TaskSnapshot,
} from './core';
import { logTaskEvents, WEB } from './events';

// The logic lives in ./core, shared with the MCP tools; these read the user
// from the session and the timezone from the tz cookie.

export type { RolledForward, TaskSnapshot } from './core';

const VALID_SORT_MODES: SortMode[] = ['manual', 'alpha', 'created', 'remind', 'deadline'];

function refresh() {
  revalidatePath('/tasks', 'layout');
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

  refresh();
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

  refresh();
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

  refresh();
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

  refresh();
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

  refresh();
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
    await logTaskEvents(session.userId, movedTaskIds, 'updated', WEB);
  } else {
    const doomed = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.boardId, id), eq(tasks.userId, session.userId)));
    snapshot = await deleteTasks(session.userId, doomed.map((t) => t.id), WEB);
  }

  await db
    .delete(taskBoards)
    .where(and(eq(taskBoards.id, id), eq(taskBoards.userId, session.userId)));

  refresh();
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
    await logTaskEvents(session.userId, snapshot.movedTaskIds, 'updated', WEB);
  }
  const { error } = await restoreTasks(session.userId, snapshot.tasks, WEB);

  refresh();
  return error ? { error } : {};
}

// ==========================================
// Tasks
// ==========================================

export async function restoreTasksAction(snapshot: TaskSnapshot): Promise<{ error?: string }> {
  const session = await requireAuth();
  track(session.userId, 'undo.task');
  const { error } = await restoreTasks(session.userId, snapshot, WEB);
  refresh();
  return error ? { error } : {};
}

/** Move a rolling task on without recording it as done. */
export async function skipOccurrenceAction(taskId: number): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.skip');
  await skipOccurrence(session.userId, await getViewerTimeZone(), taskId, WEB);
  refresh();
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

  await setDeadline(session.userId, await getViewerTimeZone(), taskId, next, WEB);
  refresh();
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
  await setDeadline(session.userId, await getViewerTimeZone(), taskId, dueDatetime, WEB);
  refresh();
}

export async function createTaskAction(
  boardId: number,
  title: string,
  parentId: number | null = null,
  details: NewTaskDetails = {}
): Promise<number> {
  const session = await requireAuth();
  track(session.userId, 'task.create');
  const id = await createTask(session.userId, await getViewerTimeZone(), boardId, title, parentId, details, WEB);
  refresh();
  return id;
}

/** Create many tasks at once from a pasted list. See createTasksBulk. */
export async function createTasksBulkAction(
  boardId: number,
  items: { title: string; depth: number; dueDate: string | null }[]
): Promise<number> {
  const session = await requireAuth();
  track(session.userId, 'task.bulk_create');
  const created = await createTasksBulk(session.userId, await getViewerTimeZone(), boardId, items, WEB);
  if (created > 0) refresh();
  return created;
}

export async function updateTaskAction(
  id: number,
  fields: { title?: string; description?: string | null }
): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.edit');
  if (fields.title === undefined && fields.description === undefined) return;
  await updateTask(session.userId, await getViewerTimeZone(), id, fields, WEB);
  refresh();
}

export async function setTaskStarredAction(id: number, starred: boolean): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.star');
  await updateTask(session.userId, await getViewerTimeZone(), id, { starred }, WEB);
  refresh();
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
  refresh();
}

/**
 * Tick or untick a task, optionally carrying its subtree with it. Returns the
 * ids it changed and what a repeat's roll did, for Undo.
 */
export async function toggleTaskCompletionAction(
  id: number,
  completed: boolean,
  cascade: boolean
): Promise<{ changed: number[]; rolled: RolledForward | null }> {
  const session = await requireAuth();
  track(session.userId, 'task.complete');
  const result = await setTaskCompleted(session.userId, await getViewerTimeZone(), id, completed, cascade, WEB);
  if (result.changed.length > 0) refresh();
  return result;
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
  await setTasksCompletion(session.userId, ids, completed, rolled, WEB);
  refresh();
}

export async function deleteTaskAction(id: number): Promise<TaskSnapshot> {
  const session = await requireAuth();
  track(session.userId, 'task.delete');
  const snapshot = await deleteTask(session.userId, id, WEB);
  refresh();
  return snapshot;
}

/** Move a task: what a drag commits, and what the keyboard reorder shortcuts call. */
export async function moveTaskAction(id: number, target: MoveTarget): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.move');
  await updateTask(session.userId, await getViewerTimeZone(), id, { move: target }, WEB);
  refresh();
}

export async function setTaskTagsAction(taskId: number, tagIds: number[]): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.tags');
  await updateTask(session.userId, await getViewerTimeZone(), taskId, { tagIds }, WEB);
  refresh();
}

/** Set (or clear) a task's deadline and reminder, typed in the viewer's timezone. */
export async function setTaskScheduleAction(taskId: number, input: ScheduleInput): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.schedule');
  await updateTask(session.userId, await getViewerTimeZone(), taskId, { schedule: input }, WEB);
  refresh();
}

/** Set (or clear) a task's repeat rule and its optional numbering. */
export async function setTaskRecurrenceAction(
  taskId: number,
  rrule: string | null,
  counterStart: number | null,
  counterEnd: number | null
): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.recurrence');
  await updateTask(session.userId, await getViewerTimeZone(), taskId, { recurrence: { rrule, counterStart, counterEnd } }, WEB);
  refresh();
}

/** Move a task and everything under it to another board. */
export async function moveTaskToBoardAction(id: number, boardId: number): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'task.move_board');
  await updateTask(session.userId, await getViewerTimeZone(), id, { boardId }, WEB);
  refresh();
}

/** Clear out a board's finished tasks. History in task_completions survives. */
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

  const snapshot = await deleteTasks(session.userId, [...all], WEB);
  refresh();
  return snapshot;
}
