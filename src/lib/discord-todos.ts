// Tasks from Discord: /tda, /tdc, /tdr, /tdl and the pinned list. The writes
// go through the same task core as the web app (features/tasks/server/core),
// so completing from Discord records history and rolls a repeat forward
// exactly as ticking it in the browser does.

import { db } from '../db';
import { discordLinks, taskBoards, taskCompletions, tasks } from '../db/schema';
import { and, asc, eq, gte, isNotNull, isNull } from 'drizzle-orm';
import {
  assignTaskNumbers,
  createTask,
  deleteTask,
  setTaskCompleted,
  tasksChanged,
} from '@/features/tasks/server/core';
import { ensureDefaultBoard, getBoards, getTaskTagOptions } from '@/features/tasks/server/queries';
import { parseTaskText, resolveNames, type ParsedTaskText } from './task-text';
import { describeRrule } from './task-text/repeat';
import { displayTitle } from './taskSchedule';
import { compareTodoRows, dueView } from './discord-todos-format';
import { convertDbString, dateToServerDbString, SERVER_TIMEZONE, shiftDateStr } from './timezone';
import { PRIORITY_LABELS, type Priority } from './tasks';

export interface TodoItem {
  id: number;
  /** Null on a line that was ticked off today: completing frees the number. */
  number: number | null;
  title: string;
  /** 0 none ... 3 high. */
  priority: number;
  /** "Fri 5pm", "ASAP", or null. */
  due: string | null;
  overdue: boolean;
  repeat: string | null;
  /** Set when the task isn't on the default board. */
  board: string | null;
  /** Ticked off today, in the person's timezone. Shown struck through until midnight. */
  done?: true;
}

/** "YYYY-MM-DD HH:MM" now, in `timeZone`. */
function nowIn(timeZone: string): string {
  return convertDbString(dateToServerDbString(new Date()), SERVER_TIMEZONE, timeZone).slice(0, 16);
}

/** "YYYY-MM-DD" today in `timeZone`; the pinned list re-renders when it changes. */
export function todayIn(timeZone: string): string {
  return nowIn(timeZone).slice(0, 10);
}

/**
 * Open top-level tasks, most important first, then soonest due: ASAP, then
 * by deadline, then undated. Tasks ticked off today stay in their place,
 * marked `done`, until the person's midnight.
 */
export async function listTodos(userId: number, timeZone: string): Promise<TodoItem[]> {
  // Tasks from before numbers existed, or moved to the top level, get theirs.
  assignTaskNumbers(userId);

  const defaultBoard = await ensureDefaultBoard(userId);
  const rows = await db
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      counterValue: tasks.counterValue,
      priority: tasks.priority,
      dueDatetime: tasks.dueDatetime,
      dueHasTime: tasks.dueHasTime,
      dueAsap: tasks.dueAsap,
      rrule: tasks.rrule,
      boardId: tasks.boardId,
      boardName: taskBoards.name,
    })
    .from(tasks)
    .innerJoin(taskBoards, eq(taskBoards.id, tasks.boardId))
    .where(and(eq(tasks.userId, userId), isNull(tasks.parentId), isNull(tasks.completedAt), isNotNull(tasks.number)))
    .orderBy(asc(tasks.number));

  const today = todayIn(timeZone);
  const done = await completedToday(userId, timeZone, today);
  const now = nowIn(timeZone);

  const open = rows.map((r) => {
    const due = dueView(r, timeZone, now);
    const item: TodoItem = {
      id: r.id,
      number: r.number!,
      title: displayTitle(r.title, r.counterValue),
      priority: r.priority,
      due: due?.label ?? null,
      overdue: due?.overdue ?? false,
      repeat: r.rrule ? describeRrule(r.rrule, r.dueDatetime ? convertDbString(r.dueDatetime, SERVER_TIMEZONE, timeZone).slice(0, 10) : null) : null,
      board: r.boardId === defaultBoard ? null : r.boardName,
    };
    return { sort: { priority: r.priority, dueAsap: r.dueAsap, dueDatetime: r.dueDatetime, number: r.number }, item };
  });

  // A ticked-off task keeps its place, judged by the deadline it had when it
  // was ticked, so the line reads as crossed out rather than moved.
  const struck = done.map((c) => {
    const item: TodoItem = {
      id: c.taskId,
      number: null,
      title: c.titleSnapshot,
      priority: c.priority,
      due: null,
      overdue: false,
      repeat: null,
      board: c.boardId === defaultBoard ? null : c.boardName,
      done: true,
    };
    return { sort: { priority: c.priority, dueAsap: c.asapSnapshot, dueDatetime: c.dueSnapshot, number: null }, item };
  });

  return [...open, ...struck].sort((a, b) => compareTodoRows(a.sort, b.sort)).map((x) => x.item);
}

/**
 * Top-level tasks ticked off on `today` in `timeZone`, from the completion
 * history, so a repeating task that has already moved to its next date still
 * shows today's tick. Undoing a tick deletes its history row, so it drops out.
 */
async function completedToday(userId: number, timeZone: string, today: string) {
  // Completions are stamped on the server's clock; a two-day window covers
  // every zone's "today", and the exact day is checked after converting.
  const since = `${shiftDateStr(dateToServerDbString(new Date()).slice(0, 10), -1)} 00:00:00`;
  const rows = await db
    .select({
      taskId: taskCompletions.taskId,
      completedAt: taskCompletions.completedAt,
      titleSnapshot: taskCompletions.titleSnapshot,
      dueSnapshot: taskCompletions.dueSnapshot,
      asapSnapshot: taskCompletions.asapSnapshot,
      priority: tasks.priority,
      boardId: tasks.boardId,
      boardName: taskBoards.name,
    })
    .from(taskCompletions)
    .innerJoin(tasks, eq(tasks.id, taskCompletions.taskId))
    .innerJoin(taskBoards, eq(taskBoards.id, tasks.boardId))
    .where(and(eq(taskCompletions.userId, userId), isNull(tasks.parentId), gte(taskCompletions.completedAt, since)))
    .orderBy(asc(taskCompletions.completedAt));
  return rows.filter((r) => convertDbString(r.completedAt, SERVER_TIMEZONE, timeZone).slice(0, 10) === today);
}

export type AddResult =
  | { ok: true; added: AddedTask }
  | { ok: false; error: 'no_title' }
  | { ok: false; error: 'unknown_board'; name: string; boards: string[] }
  | { ok: false; error: 'unknown_tags'; names: string[]; tags: string[] };

export interface AddedTask {
  id: number;
  number: number;
  title: string;
  board: string;
  tags: string[];
  priority: string | null;
  due: string | null;
  repeat: string | null;
  /** The words read as the date, shown with the "Not a date" button. */
  dateText: string | null;
}

/**
 * /tda: adds the task `text` was read as, in the link's zone. `parsed` is
 * the fixed rules' reading or Claude's (src/features/claude/server/read-task).
 * The MCP tool add_task passes no text when it was given the fields.
 */
export async function addTodo(
  userId: number,
  timeZone: string,
  text: string | null,
  parsed: ParsedTaskText,
): Promise<AddResult> {
  if (!parsed.title) return { ok: false, error: 'no_title' };

  const boards = await getBoards(userId);
  const tagOptions = await getTaskTagOptions(userId);
  const names = resolveNames(parsed, boards, tagOptions);
  if (names.unknownBoard) {
    return { ok: false, error: 'unknown_board', name: names.unknownBoard, boards: boards.map((b) => b.name) };
  }
  if (names.unknownTags.length) {
    return { ok: false, error: 'unknown_tags', names: names.unknownTags, tags: tagOptions.map((t) => t.name) };
  }

  const boardId = names.board?.id ?? (await ensureDefaultBoard(userId));
  const id = await createTask(userId, timeZone, boardId, parsed.title, null, {
    dueDate: parsed.due?.date ?? null,
    dueTime: parsed.due?.time ?? null,
    asap: parsed.asap,
    tagIds: names.tags.map((t) => t.id),
    priority: parsed.priority,
    rrule: parsed.rrule,
    sourceText: text,
    sourceTitle: text ? parsed.title : null,
  });

  const [row] = await db
    .select({ number: tasks.number, dueDatetime: tasks.dueDatetime, dueHasTime: tasks.dueHasTime, dueAsap: tasks.dueAsap })
    .from(tasks)
    .where(eq(tasks.id, id));
  const board = names.board?.name ?? (await getBoards(userId)).find((b) => b.id === boardId)?.name ?? '';

  return {
    ok: true,
    added: {
      id,
      number: row.number!,
      title: parsed.title,
      board,
      tags: names.tags.map((t) => t.name),
      priority: parsed.priority ? PRIORITY_LABELS[parsed.priority as Priority].toLowerCase() : null,
      due: dueView(row, timeZone, nowIn(timeZone))?.label ?? null,
      repeat: parsed.repeatLabel,
      dateText: parsed.dateText,
    },
  };
}

/** The open top-level task carrying `number`, if any. */
async function findByNumber(userId: number, number: number) {
  assignTaskNumbers(userId);
  const [row] = await db
    .select({ id: tasks.id, title: tasks.title, counterValue: tasks.counterValue })
    .from(tasks)
    .where(and(eq(tasks.userId, userId), eq(tasks.number, number), isNull(tasks.completedAt), isNull(tasks.parentId)))
    .limit(1);
  return row ?? null;
}

/** /tdc. `next` is set when a repeat rolled the task on rather than closing it. */
export async function completeTodo(
  userId: number,
  timeZone: string,
  number: number,
): Promise<{ title: string; next: string | null } | null> {
  const task = await findByNumber(userId, number);
  if (!task) return null;
  // Subtasks go with it, as when completing a parent in the web app.
  const { rolled } = await setTaskCompleted(userId, timeZone, task.id, true, true);
  let next: string | null = null;
  if (rolled) {
    const [row] = await db
      .select({ dueDatetime: tasks.dueDatetime, dueHasTime: tasks.dueHasTime, dueAsap: tasks.dueAsap })
      .from(tasks)
      .where(eq(tasks.id, task.id));
    next = dueView(row, timeZone, nowIn(timeZone))?.label ?? null;
  }
  return { title: displayTitle(task.title, task.counterValue), next };
}

/** /tdr: deletes the task and its subtasks without recording it as done. */
export async function removeTodo(userId: number, number: number): Promise<{ title: string } | null> {
  const task = await findByNumber(userId, number);
  if (!task) return null;
  await deleteTask(userId, task.id);
  return { title: displayTitle(task.title, task.counterValue) };
}

export type NotADateResult =
  | { ok: true; title: string }
  | { ok: false; error: 'not_found' | 'already' | 'edited' };

/**
 * The button under a /tda reply: puts the date words back in the title and
 * clears the deadline and repeat. Refused once the title has been edited
 * since, so it can't undo someone's own change.
 */
export async function notADate(userId: number, timeZone: string, taskId: number): Promise<NotADateResult> {
  const [task] = await db
    .select({ title: tasks.title, sourceText: tasks.sourceText, sourceTitle: tasks.sourceTitle })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
    .limit(1);
  if (!task) return { ok: false, error: 'not_found' };
  if (!task.sourceText) return { ok: false, error: 'already' };
  // Older tasks have no sourceTitle; re-reading gives theirs, since the
  // clock only moves the dates, never which words were taken out.
  const readAs = task.sourceTitle ?? parseTaskText(task.sourceText, { now: Date.now(), timeZone }).title;
  if (readAs !== task.title) return { ok: false, error: 'edited' };

  const title = parseTaskText(task.sourceText, { now: Date.now(), timeZone, dates: false }).title;
  await db
    .update(tasks)
    .set({
      title,
      sourceText: null,
      sourceTitle: null,
      dueDatetime: null,
      dueHasTime: 0,
      dueAsap: 0,
      remindAt: null,
      remindOffsetMinutes: null,
      remindOffsetDays: null,
      remindTimeOfDay: null,
      rrule: null,
      counterValue: null,
      counterEnd: null,
    })
    .where(eq(tasks.id, taskId));
  await tasksChanged(userId);
  return { ok: true, title };
}

// ------------------------------------------------------------ pinned list

export interface TodoPin {
  channelId: string;
  messageId: string | null;
  private: boolean;
}

/** Where /todo-pin put the list; null when it's off. */
export async function getTodoPin(discordUserId: string): Promise<TodoPin | null> {
  const [row] = await db
    .select({
      channelId: discordLinks.todoPinChannelId,
      messageId: discordLinks.todoPinMessageId,
      private: discordLinks.todoPinPrivate,
    })
    .from(discordLinks)
    .where(eq(discordLinks.discordUserId, discordUserId))
    .limit(1);
  return row?.channelId ? { channelId: row.channelId, messageId: row.messageId, private: row.private === 1 } : null;
}

/**
 * Records where the bot posted the list (or, with a null channel, that it's
 * off). The list it posted is current, so it counts as synced.
 */
export async function setTodoPin(
  discordUserId: string,
  pin: TodoPin | null,
  timeZone: string,
): Promise<boolean> {
  const [link] = await db
    .select({ version: discordLinks.todoPinVersion })
    .from(discordLinks)
    .where(eq(discordLinks.discordUserId, discordUserId))
    .limit(1);
  if (!link) return false;
  await db
    .update(discordLinks)
    .set({
      todoPinChannelId: pin?.channelId ?? null,
      todoPinMessageId: pin?.messageId ?? null,
      todoPinPrivate: pin?.private ? 1 : 0,
      todoPinSyncedVersion: link.version,
      todoPinSyncedDay: pin ? todayIn(timeZone) : null,
    })
    .where(eq(discordLinks.discordUserId, discordUserId));
  return true;
}

export interface StalePin extends TodoPin {
  discordUserId: string;
  version: number;
  day: string;
  tasks: TodoItem[];
}

/**
 * Pinned lists that no longer match: a task changed since the bot last
 * edited them, or the day rolled over and "Tomorrow" became "Today".
 */
export async function listStalePins(): Promise<StalePin[]> {
  const links = await db
    .select({
      discordUserId: discordLinks.discordUserId,
      userId: discordLinks.userId,
      timeZone: discordLinks.timeZone,
      channelId: discordLinks.todoPinChannelId,
      messageId: discordLinks.todoPinMessageId,
      private: discordLinks.todoPinPrivate,
      version: discordLinks.todoPinVersion,
      syncedVersion: discordLinks.todoPinSyncedVersion,
      syncedDay: discordLinks.todoPinSyncedDay,
    })
    .from(discordLinks)
    .where(isNotNull(discordLinks.todoPinChannelId));

  const stale: StalePin[] = [];
  for (const link of links) {
    const timeZone = link.timeZone || SERVER_TIMEZONE;
    const day = todayIn(timeZone);
    if (link.version <= link.syncedVersion && link.syncedDay === day) continue;
    stale.push({
      discordUserId: link.discordUserId,
      channelId: link.channelId!,
      messageId: link.messageId,
      private: link.private === 1,
      version: link.version,
      day,
      tasks: await listTodos(link.userId, timeZone),
    });
  }
  return stale;
}

/**
 * The bot edited (or re-posted) a pinned list as of `version`. A change that
 * landed meanwhile has bumped the version past it, so it stays stale.
 */
export async function acknowledgePin(
  discordUserId: string,
  version: number,
  day: string,
  messageId: string | null,
): Promise<void> {
  await db
    .update(discordLinks)
    .set({
      todoPinSyncedVersion: version,
      todoPinSyncedDay: day,
      ...(messageId ? { todoPinMessageId: messageId } : {}),
    })
    .where(eq(discordLinks.discordUserId, discordUserId));
}

