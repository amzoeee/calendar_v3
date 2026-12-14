import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { and, asc, desc, eq, gte, inArray, isNull, lt, or } from 'drizzle-orm';
import { db } from '@/db';
import { taskCompletions, taskEvents, tasks, TASK_EVENT_KINDS } from '@/db/schema';
import { getTags } from '@/features/tags/server/queries';
import type { TagRow } from '@/features/tags/server/mutations';
import { ensureDefaultBoard, getBoards, getTagsByTask } from '@/features/tasks/server/queries';
import {
  createTask,
  deleteTask,
  restoreTasks,
  setTaskCompleted,
  setTasksCompletion,
  updateTask,
  type RolledForward,
  type TaskPatch,
  type TaskSnapshot,
} from '@/features/tasks/server/core';
import type { TaskActor } from '@/features/tasks/server/events';
import type { McpCaller } from '@/lib/mcp-tokens';
import { localRemindTime, repeatLabel } from '@/lib/taskSchedule';
import { convertDbString, dateStrInTimeZone, dateToServerDbString, dbStringToUtcMillis, SERVER_TIMEZONE } from '@/lib/timezone';
import type { UsageName } from '@/lib/usage-catalog';
import type { ToolResult } from './server';
import { formatToolTime, parseToolTime } from './time';

// The to-do list. Every write goes through the task core the web app uses, so
// completing here rolls a repeat on, and lands in the activity log, the same way.

type Run = <A>(name: UsageName, fn: (args: A) => Promise<object>) => (args: A) => Promise<ToolResult>;
type TaskRow = typeof tasks.$inferSelect;
type Due = { date: string; time: string | null };
type Remind = { offset_minutes?: number | null; offset_days?: number | null; time_of_day?: string | null };

const MAX_ACTIVITY = 5000;
// The kinds get_task_activity's groups count.
const GROUPED = ['created', 'completed', 'uncompleted', 'deleted'] as const;

export const TASK_INSTRUCTIONS =
  'Tasks are the to-do list: boards (list_boards) hold tasks, which can have one level of subtasks. A due is a day (YYYY-MM-DD) or a time ' +
  '(YYYY-MM-DDTHH:MM); complete_task on a repeating task records it and moves it to its next due. delete_task returns a snapshot that restore_tasks puts back.';

const DUE_HELP = 'YYYY-MM-DD for a day, or YYYY-MM-DDTHH:MM in your timezone for a time.';
const REPEAT_HELP = 'An RRULE like "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO". Needs a due date, its first occurrence.';
const REMIND = z
  .object({
    offset_minutes: z.number().int().min(0).optional().describe('Minutes before a due time.'),
    offset_days: z.number().int().min(0).optional().describe('Days before a due day; goes with time_of_day.'),
    time_of_day: z.string().regex(/^\d{2}:\d{2}$/).optional().describe('HH:MM in your timezone.'),
  })
  .describe('Reminder relative to the due, as in the app: offset_minutes for a due time, offset_days and time_of_day for a due day.');

const DB_DATETIME = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
const completionSchema = z.object({
  taskId: z.number().int(),
  changed: z.array(z.number().int()),
  // The task_completions row each changed task got, so the undo can tell it is still the latest.
  rows: z.array(z.number().int()),
  rolled: z
    .object({
      taskId: z.number().int(),
      previousDue: DB_DATETIME.nullable(),
      previousCounter: z.number().int().nullable(),
      previousRemindAt: DB_DATETIME.nullable(),
      resetIds: z.array(z.number().int()),
    })
    .nullable(),
});
type Completion = { taskId: number; changed: number[]; rows: number[]; rolled: RolledForward | null };

// Opaque to the client, so it passes the value back rather than editing it.
const encodeCompletion = (c: Completion) => Buffer.from(JSON.stringify(c)).toString('base64url');

function decodeCompletion(id: string): Completion {
  try {
    return completionSchema.parse(JSON.parse(Buffer.from(id, 'base64url').toString('utf8')));
  } catch {
    throw new Error('`completion_id` isn\'t a value complete_task returned.');
  }
}

// What delete_task hands out; checked loosely, the rows go back in as they came.
const snapshotSchema = z.object({
  tasks: z.array(z.looseObject({ id: z.number().int(), boardId: z.number().int(), depth: z.number().int(), title: z.string() })),
  taskTags: z.array(z.object({ taskId: z.number().int(), tagId: z.number().int() })),
  completions: z.array(z.looseObject({ id: z.number().int(), taskId: z.number().int(), completedAt: z.string(), titleSnapshot: z.string() })),
});

const titleKey = (title: string) => title.replace(/\s+/g, ' ').trim().toLowerCase();

export function registerTaskTools(server: McpServer, caller: McpCaller, run: Run): void {
  const { userId } = caller;
  const actor: TaskActor = { source: 'mcp', tokenId: caller.tokenId };
  // Read on every call: set_timezone can change it mid-session.
  const tz = () => caller.timeZone;
  const changed = () => revalidatePath('/tasks', 'layout');

  const localOf = (dbString: string) => convertDbString(dbString, SERVER_TIMEZONE, tz());

  function isOverdue(r: Pick<TaskRow, 'completedAt' | 'dueDatetime' | 'dueHasTime'>, nowDb: string, today: string) {
    if (r.completedAt || !r.dueDatetime) return false;
    return r.dueHasTime ? r.dueDatetime < nowDb : localOf(r.dueDatetime).slice(0, 10) < today;
  }

  async function taskViews(rows: TaskRow[]) {
    const boardName = new Map((await getBoards(userId)).map((b) => [b.id, b.name]));
    const allTags = await getTags(userId);
    const tagOrder = new Map(allTags.map((t, i) => [t.id, i]));
    const tagName = new Map(allTags.map((t) => [t.id, t.name]));
    const links = await getTagsByTask(rows.map((r) => r.id));
    const nowDb = dateToServerDbString(new Date());
    const today = dateStrInTimeZone(tz());

    return rows.map((r) => {
      const remind = currentRemind(r);
      return {
        id: r.id,
        title: r.title,
        notes: r.description,
        board_id: r.boardId,
        board: boardName.get(r.boardId) ?? null,
        parent_id: r.parentId,
        depth: r.depth,
        order_index: r.orderIndex,
        tags: (links[r.id] ?? [])
          .sort((a, b) => tagOrder.get(a)! - tagOrder.get(b)!)
          .map((id) => ({ id, name: tagName.get(id)! })),
        due: r.dueDatetime ? (r.dueHasTime ? formatToolTime(r.dueDatetime, tz()) : localOf(r.dueDatetime).slice(0, 10)) : null,
        due_has_time: r.dueHasTime === 1,
        asap: r.dueAsap === 1,
        overdue: isOverdue(r, nowDb, today),
        repeat: r.rrule,
        repeat_text: repeatLabel(r.rrule),
        counter_value: r.counterValue,
        counter_end: r.counterEnd,
        remind_at: r.remindAt ? formatToolTime(r.remindAt, tz()) : null,
        remind: remind && { ...remind, active: r.remindAt != null },
        starred: r.isStarred === 1,
        completed_at: r.completedAt ? formatToolTime(r.completedAt, tz()) : null,
        // created_at is UTC (CURRENT_TIMESTAMP), unlike the other columns.
        created_at: r.createdAt ? formatToolTime(dateToServerDbString(new Date(`${r.createdAt.replace(' ', 'T')}Z`)), tz()) : null,
      };
    });
  }

  async function findTask(id: number): Promise<TaskRow> {
    const [row] = await db.select().from(tasks).where(and(eq(tasks.userId, userId), eq(tasks.id, id)));
    if (!row) throw new Error(`No task with id ${id}.`);
    return row;
  }

  const taskView = async (id: number) => (await taskViews([await findTask(id)]))[0];

  function readDue(input: string): Due {
    const s = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { date: s, time: null };
    const local = localOf(parseToolTime(s, tz()));
    return { date: local.slice(0, 10), time: local.slice(11, 16) };
  }

  function readRepeat(input: string): string {
    const rule = input.trim().replace(/^RRULE:/i, '').toUpperCase();
    if (!/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[A-Z0-9,+-]+)*$/.test(rule)) {
      throw new Error(`Can't read "${input}" as a repeat. ${REPEAT_HELP}`);
    }
    return rule;
  }

  /** The task's due as typed in this timezone. */
  function currentDue(r: TaskRow): Due | null {
    if (!r.dueDatetime) return null;
    const local = localOf(r.dueDatetime);
    return { date: local.slice(0, 10), time: r.dueHasTime ? local.slice(11, 16) : null };
  }

  /** The task's reminder offset, its time of day read in this timezone. */
  function currentRemind(r: TaskRow) {
    if (r.remindOffsetMinutes == null && r.remindOffsetDays == null) return null;
    return {
      offset_minutes: r.remindOffsetMinutes,
      offset_days: r.remindOffsetDays,
      time_of_day: r.remindTimeOfDay && r.dueDatetime ? localRemindTime(r.remindTimeOfDay, r.dueDatetime, tz()) : null,
    };
  }

  /** The reminder columns for `due`, refusing a shape the app's picker wouldn't offer for it. */
  function reminderFor(due: Due | null, remind: Remind | null) {
    if (!remind) return { remindOffsetMinutes: null, remindOffsetDays: null, remindTimeOfDay: null };
    if (!due) throw new Error('A reminder needs a due date.');
    if (due.time) {
      if (remind.offset_minutes == null || remind.offset_days != null || remind.time_of_day != null) {
        throw new Error('With a due time, remind takes offset_minutes only.');
      }
      return { remindOffsetMinutes: remind.offset_minutes, remindOffsetDays: null, remindTimeOfDay: null };
    }
    if (remind.offset_days == null || !remind.time_of_day || remind.offset_minutes != null) {
      throw new Error('With a due day, remind takes offset_days and time_of_day.');
    }
    return { remindOffsetMinutes: null, remindOffsetDays: remind.offset_days, remindTimeOfDay: remind.time_of_day };
  }

  /**
   * Tag ids from ids and names. Only tags the tasks page shows count: scope
   * "task" or "both", not archived. A name matches exactly first, then ignoring case.
   */
  async function tagIdsFor(ids: number[] = [], names: string[] = []): Promise<number[]> {
    const all = await getTags(userId);
    const usable = all.filter((t) => t.scope !== 'event' && !t.isArchived);
    const refuse = (what: string, tag: TagRow | undefined): never => {
      if (!tag) throw new Error(`No tag ${what}. list_tags shows them.`);
      throw new Error(`Tag "${tag.name}" can't go on a task: it is ${tag.isArchived ? 'archived' : 'for events only'}.`);
    };
    for (const id of ids) {
      if (!usable.some((t) => t.id === id)) refuse(`with id ${id}`, all.find((t) => t.id === id));
    }
    const named = names.map((name) => {
      const wanted = name.trim().replace(/^#/, '');
      const match = (list: TagRow[]) =>
        list.find((t) => t.name === wanted) ?? list.find((t) => t.name.toLowerCase() === wanted.toLowerCase());
      return (match(usable) ?? refuse(`named "${name}"`, match(all))).id;
    });
    return [...new Set([...ids, ...named])];
  }

  // ---- Read ---------------------------------------------------------------

  server.registerTool(
    'get_account',
    {
      description: 'The account this token speaks for, and the timezone tool times are read in.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    run('mcp.get_account', async () => ({ user_id: userId, username: caller.username, timezone: tz() })),
  );

  server.registerTool(
    'list_boards',
    {
      description: 'Lists task boards in the app\'s order. add_task uses the default one when no board is given.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    run('mcp.list_boards', async () => {
      const defaultId = await ensureDefaultBoard(userId);
      const boards = await getBoards(userId);
      return {
        boards: boards.map((b) => ({ id: b.id, name: b.name, is_default: b.id === defaultId, sort_mode: b.sortMode, order_index: b.orderIndex })),
      };
    }),
  );

  server.registerTool(
    'list_tasks',
    {
      description:
        'Lists open tasks, board by board in the app\'s order, each board\'s tasks in its own order with subtasks under their parent. ' +
        'A title can hold "{n}", which stands for counter_value.',
      inputSchema: {
        board_id: z.number().int().optional().describe('Only this board.'),
        include_subtasks: z.boolean().optional().describe('Default true.'),
        completed_since: z.string().optional().describe(`Also tasks completed at or after this. ${DUE_HELP}`),
      },
      annotations: { readOnlyHint: true },
    },
    run('mcp.list_tasks', async (args: { board_id?: number; include_subtasks?: boolean; completed_since?: string }) => {
      const boards = await getBoards(userId);
      if (args.board_id != null && !boards.some((b) => b.id === args.board_id)) throw new Error(`No board with id ${args.board_id}.`);
      const since = args.completed_since ? parseToolTime(args.completed_since, tz()) : null;
      const rows = await db
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.userId, userId),
            since ? or(isNull(tasks.completedAt), gte(tasks.completedAt, since)) : isNull(tasks.completedAt),
            args.board_id != null ? eq(tasks.boardId, args.board_id) : undefined,
            args.include_subtasks === false ? isNull(tasks.parentId) : undefined,
          ),
        );

      const boardOrder = new Map(boards.map((b, i) => [b.id, i]));
      const ids = new Set(rows.map((r) => r.id));
      const byOrder = (a: TaskRow, b: TaskRow) => a.orderIndex - b.orderIndex || a.id - b.id;
      const children = new Map<number, TaskRow[]>();
      for (const r of [...rows].sort(byOrder)) {
        if (r.parentId != null && ids.has(r.parentId)) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r]);
      }
      const walk = (r: TaskRow): TaskRow[] => [r, ...(children.get(r.id) ?? []).flatMap(walk)];
      const listed = rows
        .filter((r) => r.parentId == null || !ids.has(r.parentId))
        .sort((a, b) => boardOrder.get(a.boardId)! - boardOrder.get(b.boardId)! || byOrder(a, b))
        .flatMap(walk);
      return { tasks: await taskViews(listed) };
    }),
  );

  server.registerTool(
    'get_task',
    {
      description: 'One task by id, open or completed.',
      inputSchema: { id: z.number().int() },
      annotations: { readOnlyHint: true },
    },
    run('mcp.get_task', async ({ id }: { id: number }) => ({ task: await taskView(id) })),
  );

  server.registerTool(
    'get_task_activity',
    {
      description:
        'Task activity in [start, end): every task created, completed, uncompleted, deleted, restored or updated (title, due, board or tags), ' +
        'oldest first, with totals, counts grouped by day, board, tag or source, and how many tasks are open and overdue now. ' +
        'avg_completion_hours is the mean time from a task\'s creation (or its previous completion, for a repeat) to each completion in the range.',
      inputSchema: {
        start: z.string().describe(DUE_HELP),
        end: z.string().describe(DUE_HELP),
        group_by: z.enum(['day', 'board', 'tag', 'source']).optional().describe('Default "day". A task with several tags counts under each.'),
      },
      annotations: { readOnlyHint: true },
    },
    run('mcp.get_task_activity', async (args: { start: string; end: string; group_by?: 'day' | 'board' | 'tag' | 'source' }) => {
      const startDb = parseToolTime(args.start, tz());
      const endDb = parseToolTime(args.end, tz());
      if (endDb <= startDb) throw new Error('`end` must be after `start`.');
      const rows = await db
        .select()
        .from(taskEvents)
        .where(and(eq(taskEvents.userId, userId), gte(taskEvents.at, startDb), lt(taskEvents.at, endDb)))
        .orderBy(asc(taskEvents.at), asc(taskEvents.id));

      const totals = Object.fromEntries(TASK_EVENT_KINDS.map((k) => [k, 0]));
      const groups = new Map<string, { key: string } & Record<(typeof GROUPED)[number], number>>();
      const groupBy = args.group_by ?? 'day';
      for (const e of rows) {
        totals[e.kind] += 1;
        const keys =
          groupBy === 'day' ? [localOf(e.at).slice(0, 10)]
          : groupBy === 'board' ? [e.snapshot.board ?? '(no board)']
          : groupBy === 'tag' ? (e.snapshot.tags.length ? e.snapshot.tags : ['(no tag)'])
          : [e.source ?? 'unknown'];
        for (const key of keys) {
          const g = groups.get(key) ?? { key, created: 0, completed: 0, uncompleted: 0, deleted: 0 };
          for (const kind of GROUPED) if (e.kind === kind) g[kind] += 1;
          groups.set(key, g);
        }
      }

      // Each completion's wait: since the task's creation, or a repeat's previous completion.
      const doneIds = [...new Set(rows.filter((e) => e.kind === 'completed').map((e) => e.taskId))];
      const history = doneIds.length
        ? await db
            .select({ taskId: taskEvents.taskId, kind: taskEvents.kind, at: taskEvents.at })
            .from(taskEvents)
            .where(
              and(
                eq(taskEvents.userId, userId),
                inArray(taskEvents.taskId, doneIds),
                inArray(taskEvents.kind, ['created', 'completed']),
                lt(taskEvents.at, endDb),
              ),
            )
            .orderBy(asc(taskEvents.at), asc(taskEvents.id))
        : [];
      const lastStart = new Map<number, string>();
      const waits: number[] = [];
      for (const e of history) {
        const from = lastStart.get(e.taskId);
        if (e.kind === 'completed' && from && e.at >= startDb) waits.push(dbStringToUtcMillis(e.at) - dbStringToUtcMillis(from));
        lastStart.set(e.taskId, e.at);
      }

      const open = await db
        .select({ completedAt: tasks.completedAt, dueDatetime: tasks.dueDatetime, dueHasTime: tasks.dueHasTime })
        .from(tasks)
        .where(and(eq(tasks.userId, userId), isNull(tasks.completedAt)));
      const nowDb = dateToServerDbString(new Date());
      const today = dateStrInTimeZone(tz());

      return {
        events: rows.slice(0, MAX_ACTIVITY).map((e) => ({
          at: formatToolTime(e.at, tz()),
          kind: e.kind,
          task_id: e.taskId,
          title: e.snapshot.title,
          board: e.snapshot.board,
          tags: e.snapshot.tags,
          source: e.source,
        })),
        ...(rows.length > MAX_ACTIVITY ? { truncated: `Only the first ${MAX_ACTIVITY} of ${rows.length} events; totals and groups count them all.` } : {}),
        totals,
        groups: [...groups.values()].sort((a, b) => a.key.localeCompare(b.key)),
        open_now: open.length,
        overdue_now: open.filter((r) => isOverdue(r, nowDb, today)).length,
        avg_completion_hours: waits.length ? Math.round((waits.reduce((a, b) => a + b, 0) / waits.length / 3_600_000) * 10) / 10 : null,
      };
    }),
  );

  // ---- Write --------------------------------------------------------------

  server.registerTool(
    'add_task',
    {
      description:
        'Adds a task, at the top of its board, or as the last subtask of parent_id. Returns it; delete_task undoes it. ' +
        'With if_new, an open task with the same title (ignoring case) comes back as `existing` and nothing is added.',
      inputSchema: {
        title: z.string().trim().min(1).max(500),
        notes: z.string().optional(),
        board_id: z.number().int().optional().describe('Default: the default board, or the parent\'s board.'),
        parent_id: z.number().int().optional(),
        tag_ids: z.array(z.number().int()).optional(),
        tags: z.array(z.string()).optional().describe('Tag names from list_tags.'),
        due: z.string().optional().describe(DUE_HELP),
        asap: z.boolean().optional().describe('Due as soon as possible, instead of a date.'),
        repeat: z.string().optional().describe(REPEAT_HELP),
        remind: REMIND.optional(),
        starred: z.boolean().optional(),
        if_new: z.boolean().optional(),
      },
    },
    run('mcp.add_task', async (args: {
      title: string;
      notes?: string;
      board_id?: number;
      parent_id?: number;
      tag_ids?: number[];
      tags?: string[];
      due?: string;
      asap?: boolean;
      repeat?: string;
      remind?: Remind;
      starred?: boolean;
      if_new?: boolean;
    }) => {
      if (args.if_new) {
        const open = await db.select().from(tasks).where(and(eq(tasks.userId, userId), isNull(tasks.completedAt)));
        const existing = open.find((r) => titleKey(r.title) === titleKey(args.title));
        if (existing) return { existing: (await taskViews([existing]))[0] };
      }
      const due = args.due ? readDue(args.due) : null;
      if (args.asap && due) throw new Error('A task is either ASAP or due on a date, not both.');
      const rrule = args.repeat ? readRepeat(args.repeat) : null;
      if (rrule && !due) throw new Error('A repeat needs a due date, its first occurrence.');
      const boardId =
        args.board_id ?? (args.parent_id != null ? (await findTask(args.parent_id)).boardId : await ensureDefaultBoard(userId));

      const id = await createTask(userId, tz(), boardId, args.title, args.parent_id ?? null, {
        dueDate: due?.date,
        dueTime: due?.time,
        asap: args.asap,
        tagIds: await tagIdsFor(args.tag_ids, args.tags),
        ...reminderFor(due, args.remind ?? null),
        description: args.notes,
        starred: args.starred,
        rrule,
      }, actor);
      changed();
      return { task: await taskView(id) };
    }),
  );

  server.registerTool(
    'update_task',
    {
      description:
        'Changes a task. Fields left out are kept; null clears notes, due, repeat, remind, or parent_id (making it top-level). ' +
        'tags or tag_ids replaces the whole set. board_id alone moves it, with its subtasks, to the top of that board. Returns it as it is now.',
      inputSchema: {
        id: z.number().int(),
        title: z.string().trim().min(1).max(500).optional(),
        notes: z.string().nullable().optional(),
        board_id: z.number().int().optional(),
        parent_id: z.number().int().nullable().optional().describe('Makes it the last subtask of this task.'),
        tag_ids: z.array(z.number().int()).optional().describe('Replaces the whole set; [] removes them all.'),
        tags: z.array(z.string()).optional().describe('Tag names from list_tags, instead of tag_ids.'),
        due: z.string().nullable().optional().describe(DUE_HELP),
        asap: z.boolean().optional().describe('true makes it due as soon as possible, clearing the date.'),
        repeat: z.string().nullable().optional().describe(REPEAT_HELP),
        remind: REMIND.nullable().optional(),
        starred: z.boolean().optional(),
      },
      annotations: { idempotentHint: true },
    },
    run('mcp.update_task', async (args: {
      id: number;
      title?: string;
      notes?: string | null;
      board_id?: number;
      parent_id?: number | null;
      tag_ids?: number[];
      tags?: string[];
      due?: string | null;
      asap?: boolean;
      repeat?: string | null;
      remind?: Remind | null;
      starred?: boolean;
    }) => {
      const { id, ...changes } = args;
      if (Object.values(changes).every((v) => v === undefined)) throw new Error('Nothing to change.');
      const row = await findTask(id);
      const patch: TaskPatch = { title: args.title, description: args.notes, starred: args.starred };
      if (args.tag_ids !== undefined && args.tags !== undefined) throw new Error('Give `tags` or `tag_ids`, not both.');
      if (args.tag_ids !== undefined || args.tags !== undefined) patch.tagIds = await tagIdsFor(args.tag_ids, args.tags);

      if (args.parent_id !== undefined) {
        const parent = args.parent_id === null ? null : await findTask(args.parent_id);
        const boardId = args.board_id ?? parent?.boardId ?? row.boardId;
        const parentId = parent?.id ?? null;
        if (parentId !== row.parentId || boardId !== row.boardId) {
          const siblings = await db
            .select({ id: tasks.id })
            .from(tasks)
            .where(and(eq(tasks.userId, userId), eq(tasks.boardId, boardId), parentId == null ? isNull(tasks.parentId) : eq(tasks.parentId, parentId)))
            .orderBy(asc(tasks.orderIndex), asc(tasks.id));
          const others = siblings.map((s) => s.id).filter((s) => s !== id);
          // Where add_task would put it: subtasks last, top-level tasks first.
          patch.move = { boardId, parentId, siblingIds: parentId == null ? [id, ...others] : [...others, id] };
        }
      } else if (args.board_id !== undefined && args.board_id !== row.boardId) {
        patch.boardId = args.board_id;
      }

      if (args.due !== undefined || args.asap !== undefined || args.remind !== undefined) {
        if (args.asap && args.due) throw new Error('A task is either ASAP or due on a date, not both.');
        const asap = args.asap ?? (args.due === undefined && row.dueAsap === 1);
        const due = asap ? null : args.due === undefined ? currentDue(row) : args.due === null ? null : readDue(args.due);
        let remind: Remind | null = args.remind === undefined ? currentRemind(row) : args.remind;
        // A reminder kept from before that no longer fits the due's shape goes.
        if (args.remind === undefined && remind) {
          try {
            reminderFor(due, remind);
          } catch {
            remind = null;
          }
        }
        patch.schedule = { dueDate: due?.date ?? null, dueTime: due?.time ?? null, asap, ...reminderFor(due, remind) };
      }

      if (args.repeat !== undefined) {
        patch.recurrence = { rrule: args.repeat === null ? null : readRepeat(args.repeat), counterStart: null, counterEnd: row.counterEnd };
      }
      const repeats = patch.recurrence ? patch.recurrence.rrule : row.rrule;
      if (repeats && patch.schedule && !patch.schedule.dueDate) {
        throw new Error('A repeating task needs a due date. Pass repeat null as well to stop it repeating.');
      }

      await updateTask(userId, tz(), id, patch, actor);
      changed();
      return { task: await taskView(id) };
    }),
  );

  server.registerTool(
    'complete_task',
    {
      description:
        'Ticks a task off with its subtasks, the same as in the app. A repeating task is recorded as done and moves on to its next due: ' +
        '`task` is the occurrence just completed and `next` the task as it is now. uncomplete_task with `completion_id` undoes it.',
      inputSchema: { id: z.number().int() },
    },
    run('mcp.complete_task', async ({ id }: { id: number }) => {
      const before = await findTask(id);
      const { changed: ids, rolled } = await setTaskCompleted(userId, tz(), id, true, true, actor);
      if (ids.length === 0) return { task: await taskView(id), note: 'It was already completed.' };
      changed();
      const done = await db
        .select({ id: taskCompletions.id, taskId: taskCompletions.taskId, completedAt: taskCompletions.completedAt })
        .from(taskCompletions)
        .where(and(eq(taskCompletions.userId, userId), inArray(taskCompletions.taskId, ids)))
        .orderBy(desc(taskCompletions.id));
      const latest = ids.map((taskId) => done.find((c) => c.taskId === taskId)!);
      const completion_id = encodeCompletion({ taskId: id, changed: ids, rows: latest.map((c) => c.id), rolled });
      if (!rolled) return { task: await taskView(id), completion_id };

      const [task] = await taskViews([{ ...before, completedAt: latest[ids.indexOf(id)]?.completedAt ?? before.completedAt }]);
      return { task, next: await taskView(id), completion_id };
    }),
  );

  server.registerTool(
    'uncomplete_task',
    {
      description:
        'Unticks a task. With the `completion_id` complete_task returned it is that completion\'s undo, as in the app: a repeating task ' +
        'gets its previous due back, and subtasks that were already done stay done. Without it, the task and its subtasks are unticked.',
      inputSchema: {
        id: z.number().int(),
        completion_id: z.string().optional(),
      },
    },
    run('mcp.uncomplete_task', async ({ id, completion_id }: { id: number; completion_id?: string }) => {
      const row = await findTask(id);
      if (completion_id) {
        const undo = decodeCompletion(completion_id);
        if (undo.taskId !== id) throw new Error('That `completion_id` is from another task\'s complete_task.');
        // Undoing removes each task's latest completion, so each must still be the one this completion wrote.
        const latest = await db
          .select({ id: taskCompletions.id, taskId: taskCompletions.taskId })
          .from(taskCompletions)
          .where(and(eq(taskCompletions.userId, userId), inArray(taskCompletions.taskId, undo.changed)))
          .orderBy(desc(taskCompletions.id));
        const current = undo.changed.every((taskId, i) => latest.find((c) => c.taskId === taskId)?.id === undo.rows[i]);
        if (!current) throw new Error('That completion is already undone, or a task in it was completed again since.');
        await setTasksCompletion(userId, undo.changed, false, undo.rolled, actor);
      } else {
        const { changed: ids } = await setTaskCompleted(userId, tz(), id, false, true, actor);
        if (ids.length === 0) {
          return {
            task: await taskView(id),
            note: row.rrule ? 'It is open. To undo a repeating task\'s completion, pass its completion_id.' : 'It was already open.',
          };
        }
      }
      changed();
      return { task: await taskView(id) };
    }),
  );

  server.registerTool(
    'delete_task',
    {
      description: 'Deletes a task and its subtasks, completion history included. restore_tasks takes the returned snapshot to put them back.',
      inputSchema: { id: z.number().int() },
      annotations: { destructiveHint: true },
    },
    run('mcp.delete_task', async ({ id }: { id: number }) => {
      const snapshot = await deleteTask(userId, id, actor);
      changed();
      return { deleted: snapshot.tasks.map((t) => t.id), snapshot };
    }),
  );

  server.registerTool(
    'restore_tasks',
    {
      description: 'Puts back tasks delete_task removed, under their old ids, and returns the ids that went back in. Their board must still exist.',
      inputSchema: { snapshot: snapshotSchema.describe('The snapshot delete_task returned, unchanged.') },
    },
    run('mcp.restore_tasks', async ({ snapshot }: { snapshot: z.infer<typeof snapshotSchema> }) => {
      const res = await restoreTasks(userId, snapshot as unknown as TaskSnapshot, actor);
      if (res.error) throw new Error(`${res.error}, so nothing was restored.`);
      changed();
      return { restored: res.restored };
    }),
  );
}
