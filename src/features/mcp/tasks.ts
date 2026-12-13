import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { and, eq, isNull, isNotNull } from 'drizzle-orm';
import { db } from '@/db';
import { taskBoards, tags as tagsTable, tasks } from '@/db/schema';
import type { McpCaller } from '@/lib/mcp-tokens';
import type { UsageName } from '@/lib/usage-catalog';
import { addTodo } from '@/lib/discord-todos';
import { compareTodoRows } from '@/lib/discord-todos-format';
import { describeRrule, normalizeRrule, parseTaskText, resolveNames, type ParsedTaskText } from '@/lib/task-text';
import { displayTitle } from '@/lib/taskSchedule';
import type { Priority } from '@/lib/tasks';
import { convertDbString, dateToServerDbString, SERVER_TIMEZONE } from '@/lib/timezone';
import {
  assignTaskNumbers,
  deleteTask,
  moveTaskToBoard,
  replaceTaskTags,
  setTaskCompleted,
  setTaskDue,
  tasksChanged,
} from '@/features/tasks/server/core';
import { getBoards, getTagsByTask, getTaskTagOptions } from '@/features/tasks/server/queries';
import { DUET_TAG, ensureDuetTag } from './duet';
import type { ToolResult } from './server';
import { formatToolTime, parseToolTime } from './time';

// The to-do list, the same tasks and numbers as /tda, /tdc and /tdl in
// Discord. Every write goes through the task core the web app and the bot
// use, so completing here rolls a repeat on and records history the same way.

type Run = <A>(name: UsageName, fn: (args: A) => Promise<object>) => (args: A) => Promise<ToolResult>;

const PRIORITY_NAMES = ['none', 'low', 'medium', 'high'] as const;
type PriorityName = (typeof PRIORITY_NAMES)[number];

const DUE_HELP = 'YYYY-MM-DD for a day, or YYYY-MM-DDTHH:MM in your timezone for a time.';
const REPEAT_HELP =
  'How it repeats: a phrase like "every mon", "every other week", "every 3rd fri", "daily", or an RRULE like ' +
  '"FREQ=WEEKLY;INTERVAL=1;BYDAY=MO". A repeat needs a due date, its first occurrence.';
const PUBLIC_HELP =
  'true puts it on the person\'s public list, pinned in their Discord home channel for others to see; false keeps it ' +
  'private (their DM list and the web app only).';
const FROM_DUET_HELP =
  `true for a task Claude Duet (or another assistant acting on its own) is handing over: it goes on the default board, tagged #${DUET_TAG}, ` +
  'private, and when an open task already has this title it is returned as `existing` instead of adding a second one. ' +
  'Leave out board and public with it.';
const NOTES_HELP =
  'Notes on the task, shown under it in the web app: details that don\'t fit the title, such as links, an agenda, ' +
  'addresses, or context from a message or meeting.';
// Notes come back cut short: a list stays readable, and one task shows a lot more.
const LIST_NOTES = 200;
const TASK_NOTES = 2000;
const NOTES_MAX = 10_000;
const TASK_REF = {
  number: z.number().int().min(1).optional().describe('The task\'s number from list_tasks, the same as in Discord.'),
  id: z.number().int().optional().describe('The task\'s id, which also reaches subtasks and completed tasks.'),
};

export const TASK_INSTRUCTIONS =
  'Tasks (list_tasks, add_task, update_task, complete_task, remove_task) are the to-do list. Open top-level tasks carry ' +
  'numbers, the same ones the Discord bot shows; a number is freed when its task is done or removed. A public task also shows ' +
  'in the list pinned in the person\'s Discord home channel, where others can see it; a private one only in their DM list ' +
  'and the web app. New tasks are private unless the person asks for their public list. A task can carry notes for the ' +
  'details that don\'t fit its title, such as links, an agenda or context.';

interface TaskRow {
  id: number;
  number: number | null;
  title: string;
  counterValue: number | null;
  parentId: number | null;
  priority: number;
  dueDatetime: string | null;
  dueHasTime: number;
  dueAsap: number;
  rrule: string | null;
  completedAt: string | null;
  isPublic: number;
  boardName: string;
  description: string | null;
}

const taskColumns = {
  id: tasks.id,
  number: tasks.number,
  title: tasks.title,
  counterValue: tasks.counterValue,
  parentId: tasks.parentId,
  priority: tasks.priority,
  dueDatetime: tasks.dueDatetime,
  dueHasTime: tasks.dueHasTime,
  dueAsap: tasks.dueAsap,
  rrule: tasks.rrule,
  completedAt: tasks.completedAt,
  isPublic: tasks.isPublic,
  boardName: taskBoards.name,
  description: tasks.description,
};

/** A task's notes for a tool result, cut to `limit` characters with a mark that there's more. */
function notesOut(notes: string | null, limit: number) {
  if (!notes) return {};
  if (notes.length <= limit) return { notes };
  return { notes: `${notes.slice(0, limit).trimEnd()}…`, notes_cut: true };
}

export function registerTaskTools(server: McpServer, caller: McpCaller, run: Run): void {
  const { userId } = caller;
  // For the activity log: no token means Claude answering in Discord.
  const source = caller.tokenId == null ? 'claude' : 'mcp';
  // Read on every call: set_timezone can change it mid-session.
  const tz = () => caller.timeZone;

  /** A deadline as the tools show it: a date, or a time with its offset. */
  function dueOut(row: Pick<TaskRow, 'dueDatetime' | 'dueHasTime'>): string | null {
    if (!row.dueDatetime) return null;
    return row.dueHasTime
      ? formatToolTime(row.dueDatetime, tz())
      : convertDbString(row.dueDatetime, SERVER_TIMEZONE, tz()).slice(0, 10);
  }

  async function taskViews(rows: TaskRow[], notesLimit = LIST_NOTES) {
    const tagIds = await getTagsByTask(rows.map((r) => r.id));
    const names = new Map(
      (await db.select({ id: tagsTable.id, name: tagsTable.name }).from(tagsTable).where(eq(tagsTable.userId, userId))).map(
        (t) => [t.id, t.name],
      ),
    );
    const nowLocal = convertDbString(dateToServerDbString(new Date()), SERVER_TIMEZONE, tz()).slice(0, 16);
    return rows.map((r) => {
      const due = dueOut(r);
      const local = r.dueDatetime ? convertDbString(r.dueDatetime, SERVER_TIMEZONE, tz()).slice(0, 16) : null;
      const overdue = !r.completedAt && local != null && (r.dueHasTime ? local < nowLocal : local.slice(0, 10) < nowLocal.slice(0, 10));
      return {
        id: r.id,
        number: r.number,
        title: displayTitle(r.title, r.counterValue),
        board: r.boardName,
        tags: (tagIds[r.id] ?? []).map((id) => names.get(id)).filter(Boolean),
        priority: PRIORITY_NAMES[r.priority] ?? 'none',
        public: r.isPublic === 1,
        due,
        ...(r.dueAsap ? { asap: true } : {}),
        ...(overdue ? { overdue: true } : {}),
        ...(r.rrule ? { repeat: { rule: r.rrule, words: describeRrule(r.rrule, local?.slice(0, 10)) } } : {}),
        ...(r.parentId != null ? { parent_id: r.parentId } : {}),
        ...(r.completedAt ? { completed: true } : {}),
        ...notesOut(r.description, notesLimit),
      };
    });
  }

  async function loadTask(id: number) {
    const [row] = await db
      .select(taskColumns)
      .from(tasks)
      .innerJoin(taskBoards, eq(taskBoards.id, tasks.boardId))
      .where(and(eq(tasks.userId, userId), eq(tasks.id, id)));
    if (!row) throw new Error(`No task with id ${id}.`);
    const [view] = await taskViews([row], TASK_NOTES);
    const subtasks = await db
      .select({ id: tasks.id, title: tasks.title, counterValue: tasks.counterValue, completedAt: tasks.completedAt })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), eq(tasks.parentId, id)));
    return {
      row,
      view: {
        ...view,
        ...(subtasks.length
          ? { subtasks: subtasks.map((s) => ({ id: s.id, title: displayTitle(s.title, s.counterValue), ...(s.completedAt ? { done: true } : {}) })) }
          : {}),
      },
    };
  }

  /** Lowercase with runs of spaces collapsed, for matching titles. */
  const titleKey = (title: string) => title.replace(/\s+/g, ' ').trim().toLowerCase();

  /** Tasks, open or done, whose title is `title` (or contains it, with `partial`), top-level ones first. */
  async function tasksTitled(title: string, { open, partial = false }: { open: boolean; partial?: boolean }): Promise<TaskRow[]> {
    const wanted = titleKey(title);
    const rows = await db
      .select(taskColumns)
      .from(tasks)
      .innerJoin(taskBoards, eq(taskBoards.id, tasks.boardId))
      .where(and(eq(tasks.userId, userId), open ? isNull(tasks.completedAt) : isNotNull(tasks.completedAt)));
    const matches = (key: string) => (partial ? key.includes(wanted) : key === wanted);
    return rows
      .filter((r) => matches(titleKey(r.title)) || matches(titleKey(displayTitle(r.title, r.counterValue))))
      .sort((a, b) => Number(a.parentId != null) - Number(b.parentId != null) || (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  }

  /**
   * The open task `title` names: an exact title first, else the one title
   * containing it. With none open, a done task of that exact title comes back
   * as `done`, so closing it twice isn't an error.
   */
  async function openTaskByTitle(title: string): Promise<{ id: number } | { done: TaskRow }> {
    assignTaskNumbers(userId);
    const exact = await tasksTitled(title, { open: true });
    const found = exact.length ? exact : await tasksTitled(title, { open: true, partial: true });
    if (found.length === 1) return { id: found[0].id };
    if (found.length > 1) {
      const listed = found
        .slice(0, 10)
        .map((r) => `${r.number != null ? `#${r.number} ` : ''}"${displayTitle(r.title, r.counterValue)}" (id ${r.id})`)
        .join(', ');
      throw new Error(`Several open tasks match "${title}": ${listed}. Call complete_task again with the id of the one you mean.`);
    }
    const [done] = await tasksTitled(title, { open: false });
    if (done) return { done };
    throw new Error(`No open task is titled "${title}" or has it in its title. list_tasks shows the open tasks; it may have been removed.`);
  }

  /** The id `number` or `id` points at. */
  async function taskId(ref: { number?: number; id?: number }): Promise<number> {
    if ((ref.number == null) === (ref.id == null)) throw new Error('Give exactly one of `number` or `id`.');
    if (ref.id != null) return ref.id;
    assignTaskNumbers(userId);
    const [row] = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), eq(tasks.number, ref.number!), isNull(tasks.completedAt), isNull(tasks.parentId)));
    if (!row) throw new Error(`No open task numbered ${ref.number}. list_tasks shows the numbers.`);
    return row.id;
  }

  function readDue(input: string): { date: string; time: string | null } {
    const s = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      parseToolTime(s, tz());
      return { date: s, time: null };
    }
    const local = convertDbString(parseToolTime(s, tz()), SERVER_TIMEZONE, tz());
    return { date: local.slice(0, 10), time: local.slice(11, 16) };
  }

  /** An RRULE, or a phrase read by the same grammar as /tda, with the first date the phrase gives. */
  function readRepeat(input: string): { rrule: string; first: { date: string; time: string | null } | null } {
    const rule = normalizeRrule(input);
    if (rule) return { rrule: rule, first: null };
    const parsed = parseTaskText(input, { now: Date.now(), timeZone: tz() });
    if (!parsed.rrule || parsed.title) {
      throw new Error(`Can't read "${input}" as a repeat. ${REPEAT_HELP}`);
    }
    return { rrule: parsed.rrule, first: parsed.due };
  }

  async function names(board: string | undefined, tagNames: string[] | undefined) {
    const boards = await getBoards(userId);
    const tagOptions = await getTaskTagOptions(userId);
    const found = resolveNames({ board: board ?? null, tags: tagNames ?? [] }, boards, tagOptions);
    if (found.unknownBoard) {
      throw new Error(`No board named "${found.unknownBoard}". Boards: ${boards.map((b) => b.name).join(', ') || 'none'}.`);
    }
    if (found.unknownTags.length) {
      throw new Error(
        `No task tag named ${found.unknownTags.map((n) => `"${n}"`).join(', ')}. Task tags: ${tagOptions.map((t) => t.name).join(', ') || 'none'}.`,
      );
    }
    return found;
  }

  // ---- Read ---------------------------------------------------------------

  server.registerTool(
    'list_tasks',
    {
      title: 'List tasks',
      description:
        'Lists open top-level tasks in the order the Discord list shows them: high priority first, then ASAP, then soonest due, then undated. ' +
        'Each has its number, board, tags, priority, public (shown in the Discord home channel too), due (a date, or a time with offset), ' +
        `repeat, overdue when it is, and its notes, cut to ${LIST_NOTES} characters (notes_cut says so; any other tool's result shows a task's notes in full up to ${TASK_NOTES}).`,
      inputSchema: {
        board: z.string().optional().describe('Only this board.'),
        due_before: z.string().optional().describe(`Only tasks due before this (ASAP ones included). ${DUE_HELP}`),
        include_subtasks: z.boolean().optional().describe('Also list open subtasks, each with parent_id. Default false.'),
      },
      annotations: { readOnlyHint: true },
    },
    run('mcp.list_tasks', async (args: { board?: string; due_before?: string; include_subtasks?: boolean }) => {
      assignTaskNumbers(userId);
      const board = args.board ? (await names(args.board, [])).board : null;
      const rows = await db
        .select(taskColumns)
        .from(tasks)
        .innerJoin(taskBoards, eq(taskBoards.id, tasks.boardId))
        .where(
          and(
            eq(tasks.userId, userId),
            isNull(tasks.completedAt),
            args.include_subtasks ? undefined : isNotNull(tasks.number),
            board ? eq(tasks.boardId, board.id) : undefined,
          ),
        );
      const before = args.due_before ? parseToolTime(args.due_before, tz()) : null;
      const listed = rows
        .filter((r) => !before || r.dueAsap === 1 || (r.dueDatetime != null && r.dueDatetime < before))
        .sort((a, b) => compareTodoRows(a, b));
      return { tasks: await taskViews(listed) };
    }),
  );

  // ---- Write --------------------------------------------------------------

  server.registerTool(
    'add_task',
    {
      title: 'Add task',
      annotations: { destructiveHint: false },
      description: [
        'Adds a task. Either `text`, one line in the same shorthand as Discord\'s /tda, e.g. "essay fri 5pm !h #reading ~school"',
        '(a date or repeat in words, !h/!m/!l priority, #tag, ~board, quotes keep words literal), or `title` with the other fields.',
        'Tags and boards must already exist. `notes` holds details for the task, such as links, an agenda or context.',
        'Returns the task; remove_task with its id undoes it.',
      ].join(' '),
      inputSchema: {
        text: z.string().trim().min(1).max(500).optional(),
        title: z.string().trim().min(1).max(500).optional(),
        board: z.string().optional().describe('Board name. Default: the default board.'),
        tags: z.array(z.string()).optional().describe('Task tag names.'),
        priority: z.enum(PRIORITY_NAMES).optional(),
        due: z.string().optional().describe(DUE_HELP),
        asap: z.boolean().optional().describe('Due as soon as possible, instead of a date.'),
        repeat: z.string().optional().describe(REPEAT_HELP),
        public: z.boolean().optional().describe(`${PUBLIC_HELP} Default false: private. Goes with \`text\` or \`title\`.`),
        notes: z.string().trim().min(1).max(NOTES_MAX).optional().describe(`${NOTES_HELP} Goes with \`text\` or \`title\`.`),
        from_duet: z.boolean().optional().describe(FROM_DUET_HELP),
      },
    },
    run('mcp.add_task', async (args: {
      text?: string;
      title?: string;
      board?: string;
      tags?: string[];
      priority?: PriorityName;
      due?: string;
      asap?: boolean;
      repeat?: string;
      public?: boolean;
      notes?: string;
      from_duet?: boolean;
    }) => {
      if (!args.text === !args.title) throw new Error('Give exactly one of `text` or `title`.');
      const fields = [args.board, args.tags, args.priority, args.due, args.asap, args.repeat];
      if (args.text && fields.some((f) => f !== undefined)) throw new Error('With `text`, put everything in the text; the other fields go with `title`.');

      let parsed: ParsedTaskText;
      if (args.text) {
        parsed = parseTaskText(args.text, { now: Date.now(), timeZone: tz() });
      } else {
        const repeat = args.repeat ? readRepeat(args.repeat) : null;
        const due = args.due ? readDue(args.due) : (repeat?.first ?? null);
        if (repeat && !due) throw new Error('A repeat needs a due date, its first occurrence.');
        if (args.asap && due) throw new Error('A task is either ASAP or due on a date, not both.');
        parsed = {
          title: args.title!,
          board: args.board ?? null,
          tags: args.tags ?? [],
          priority: PRIORITY_NAMES.indexOf(args.priority ?? 'none') as Priority,
          due,
          asap: args.asap ?? false,
          rrule: repeat?.rrule ?? null,
          repeatLabel: null,
          dateText: null,
        };
      }

      if (args.from_duet) {
        if (args.board !== undefined || parsed.board) {
          throw new Error('A from_duet task always goes on the default board. Call add_task again without the board (or ~board in the text).');
        }
        if (args.public) throw new Error('A from_duet task is always private. Call add_task again without public.');
        if (parsed.title) {
          const [existing] = await tasksTitled(parsed.title, { open: true });
          if (existing) {
            return {
              existing: (await loadTask(existing.id)).view,
              note: 'An open task already has this title, so nothing was added. update_task changes it; complete_task closes it when it is done.',
            };
          }
        }
        parsed = { ...parsed, tags: [...parsed.tags, await ensureDuetTag(userId)] };
      }

      const result = await addTodo(userId, tz(), args.text ?? null, parsed, args.public ?? false, args.from_duet ? 'duet' : source);
      if (!result.ok) {
        switch (result.error) {
          case 'no_title':
            throw new Error('That text is all dates and tags; say what the task is too.');
          case 'unknown_board':
            throw new Error(`No board named "${result.name}". Boards: ${result.boards.join(', ') || 'none'}.`);
          case 'unknown_tags':
            throw new Error(`No task tag named ${result.names.map((n) => `"${n}"`).join(', ')}. Task tags: ${result.tags.join(', ') || 'none'}.`);
        }
      }
      if (args.notes) {
        await db.update(tasks).set({ description: args.notes }).where(and(eq(tasks.id, result.added.id), eq(tasks.userId, userId)));
        await tasksChanged(userId);
      }
      return { created: (await loadTask(result.added.id)).view };
    }),
  );

  server.registerTool(
    'update_task',
    {
      title: 'Update task',
      description:
        'Changes a task\'s title, board, tags, priority, due date, repeat, notes or whether it is public. Fields left out are kept; due null clears the date ' +
        '(and any repeat), repeat null stops it repeating, notes null clears the notes, tags replaces the whole set. Notes hold details such as links, ' +
        'an agenda or context; notes replaces them whole, so to add to them, send the old notes with the new part. ' +
        'Returns the previous values, so it can be put back.',
      inputSchema: {
        ...TASK_REF,
        title: z.string().trim().min(1).max(500).optional(),
        board: z.string().optional().describe('Moves it, with its subtasks.'),
        tags: z.array(z.string()).optional().describe('Task tag names; [] removes them all.'),
        priority: z.enum(PRIORITY_NAMES).optional(),
        due: z.string().nullable().optional().describe(DUE_HELP),
        asap: z.boolean().optional().describe('true makes it due as soon as possible, clearing the date.'),
        repeat: z.string().nullable().optional().describe(REPEAT_HELP),
        public: z.boolean().optional().describe(PUBLIC_HELP),
        notes: z.string().trim().max(NOTES_MAX).nullable().optional().describe(`${NOTES_HELP} null or "" clears them.`),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    run('mcp.update_task', async (args: {
      number?: number;
      id?: number;
      title?: string;
      board?: string;
      tags?: string[];
      priority?: PriorityName;
      due?: string | null;
      asap?: boolean;
      repeat?: string | null;
      public?: boolean;
      notes?: string | null;
    }) => {
      const id = await taskId(args);
      const before = await loadTask(id);
      const { title, board, tags, priority, due, asap, repeat, public: isPublic, notes } = args;
      if ([title, board, tags, priority, due, asap, repeat, isPublic, notes].every((v) => v === undefined)) throw new Error('Nothing to change.');
      if (asap && due) throw new Error('A task is either ASAP or due on a date, not both.');

      // Everything is read before anything is written, so a bad field changes nothing.
      const found = await names(board, tags);
      const newDue = due == null ? due : readDue(due);
      const newRepeat = repeat == null ? repeat : readRepeat(repeat);
      const dueAfter = asap ? null : newDue !== undefined ? newDue : (before.row.dueDatetime ?? newRepeat?.first ?? null);
      if (newRepeat && !dueAfter) throw new Error('A repeat needs a due date, its first occurrence.');

      if (title !== undefined || priority !== undefined || isPublic !== undefined || notes !== undefined) {
        await db
          .update(tasks)
          .set({
            ...(title !== undefined ? { title } : {}),
            ...(priority !== undefined ? { priority: PRIORITY_NAMES.indexOf(priority) } : {}),
            ...(isPublic !== undefined ? { isPublic: isPublic ? 1 : 0 } : {}),
            ...(notes !== undefined ? { description: notes || null } : {}),
          })
          .where(and(eq(tasks.id, id), eq(tasks.userId, userId)));
      }
      if (tags !== undefined) await replaceTaskTags(id, userId, found.tags.map((t) => t.id));
      if (found.board) await moveTaskToBoard(userId, id, found.board.id);
      if (asap) await setTaskDue(userId, tz(), id, null, true);
      else if (newDue !== undefined) await setTaskDue(userId, tz(), id, newDue);
      else if (newRepeat && !before.row.dueDatetime) await setTaskDue(userId, tz(), id, newRepeat.first);
      if (newRepeat !== undefined) {
        await db
          .update(tasks)
          .set(newRepeat ? { rrule: newRepeat.rrule } : { rrule: null, counterValue: null, counterEnd: null })
          .where(and(eq(tasks.id, id), eq(tasks.userId, userId)));
      }
      await tasksChanged(userId);

      return { updated: (await loadTask(id)).view, previous: before.view };
    }),
  );

  server.registerTool(
    'complete_task',
    {
      title: 'Complete task',
      annotations: { destructiveHint: false },
      description:
        'Ticks a task off, with its subtasks, the same as in the app: it is recorded as done, and a repeating task moves on to its next due date ' +
        'instead of closing. Find it by number, id or title. completed false unticks a task by id. For a repeating task, putting ' +
        '`previous_due` back with update_task undoes the move.',
      inputSchema: {
        ...TASK_REF,
        title: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('The open task\'s title, ignoring case; part of a title works when only one open task contains it.'),
        completed: z.boolean().optional().describe('Default true.'),
      },
    },
    run('mcp.complete_task', async (args: { number?: number; id?: number; title?: string; completed?: boolean }) => {
      const completed = args.completed ?? true;
      let id: number;
      if (args.title != null) {
        if (args.number != null || args.id != null) throw new Error('Give exactly one of `number`, `id` or `title`.');
        if (!completed) throw new Error('A title only finds open tasks. To untick a task, pass its id.');
        const match = await openTaskByTitle(args.title);
        if ('done' in match) {
          const [view] = await taskViews([match.done]);
          return { already_done: view, note: 'No open task has this title; this one is already done, so nothing changed.' };
        }
        id = match.id;
      } else {
        if (args.number == null && args.id == null) throw new Error('Give exactly one of `number`, `id` or `title`.');
        id = await taskId(args);
      }
      const before = await loadTask(id);
      const { changed, rolled } = await setTaskCompleted(userId, tz(), id, completed, true, source);
      const after = (await loadTask(id)).view;
      return {
        [completed ? 'completed' : 'uncompleted']: before.view,
        ...(changed.length === 0 ? { note: `It was already ${completed ? 'done' : 'open'}.` } : {}),
        ...(rolled ? { repeats: true, previous_due: before.view.due, next_due: after.due } : {}),
        ...(completed && !rolled && changed.length ? { undo: `complete_task with id ${id} and completed false.` } : {}),
      };
    }),
  );

  server.registerTool(
    'remove_task',
    {
      title: 'Remove task',
      description:
        'Deletes a task and its subtasks without recording it as done. Returns it in full, so add_task can recreate it.',
      inputSchema: TASK_REF,
      annotations: { destructiveHint: true },
    },
    run('mcp.remove_task', async (args: { number?: number; id?: number }) => {
      const id = await taskId(args);
      const before = await loadTask(id);
      await deleteTask(userId, id, source);
      return { removed: before.view };
    }),
  );
}
