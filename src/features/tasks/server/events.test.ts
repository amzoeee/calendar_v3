import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

// The task activity log from each path that changes tasks: the web actions,
// Discord, the reminder DM's Complete button and MCP, against a real
// (in-memory) database built from the migrations.

const env = vi.hoisted(() => {
  process.env.DATABASE_PATH = ':memory:';
  return { userId: 0 };
});
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/lib/auth', () => ({ requireAuth: async () => ({ userId: env.userId }) }));
vi.mock('@/lib/server-timezone', () => ({ getViewerTimeZone: async () => 'America/Los_Angeles' }));
vi.mock('@/lib/usage', () => ({ track: () => {} }));

const { db } = await import('@/db');
const { applyMigrations } = await import('@/db/migrate');
const { asc, eq } = await import('drizzle-orm');
const { tags, taskBoards, taskCompletions, taskEvents, taskTags, tasks, users } = await import('@/db/schema');
const actions = await import('./actions');
const { createTask } = await import('./core');
const { addTodo, completeTodo, removeTodo } = await import('@/lib/discord-todos');
const { parseTaskText } = await import('@/lib/task-text');
const { actOnReminder } = await import('@/features/dm-reminders/server/task-actions');
const { buildMcpServer } = await import('@/features/mcp/server');

const TZ = 'America/Los_Angeles';
let board: number;
let tagId: number;

const log = () => db.select().from(taskEvents).orderBy(asc(taskEvents.id)).all();
const brief = () => log().map((e) => [e.taskId, e.kind, e.source]);

async function mcpCall(tokenId: number | null, name: string, args: Record<string, unknown>) {
  const server = buildMcpServer({ tokenId, userId: env.userId, username: 'kabir', timeZone: TZ });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientSide);
  const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  if (res.isError) throw new Error(res.content[0].text);
  return JSON.parse(res.content[0].text);
}

beforeAll(() => {
  applyMigrations();
  env.userId = db.insert(users).values({ username: 'kabir', passwordHash: 'x' }).returning().get().id;
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Wednesday 2026-03-04, 07:00 in Los Angeles.
  vi.setSystemTime(new Date('2026-03-04T15:00:00Z'));
  await db.delete(taskEvents);
  await db.delete(taskCompletions);
  await db.delete(taskTags);
  await db.delete(tasks);
  await db.delete(taskBoards);
  await db.delete(tags);
  board = db.insert(taskBoards).values({ userId: env.userId, name: 'Inbox', isDefault: 1, orderIndex: 0 }).returning().get().id;
  tagId = db.insert(tags).values({ userId: env.userId, name: 'reading', color: '#fff', scope: 'task', orderIndex: 0 }).returning().get().id;
});

describe('the web app', () => {
  it('logs add, complete, undo, delete and restore, with a snapshot and Pacific time', async () => {
    const id = await actions.createTaskAction(board, 'essay', null, {
      dueDate: '2026-03-06',
      dueTime: '17:00',
      priority: 3,
      tagIds: [tagId],
    });
    const { changed } = await actions.toggleTaskCompletionAction(id, true, true);
    await actions.setTaskCompletionAction(changed, false);
    const snapshot = await actions.deleteTaskAction(id);
    await actions.restoreTasksAction(snapshot);

    expect(brief()).toEqual([
      [id, 'created', 'web'],
      [id, 'completed', 'web'],
      [id, 'uncompleted', 'web'],
      [id, 'removed', 'web'],
      [id, 'restored', 'web'],
    ]);
    expect(log()[0]).toMatchObject({
      at: '2026-03-04 07:00:00',
      title: 'essay',
      boardId: board,
      boardName: 'Inbox',
      priority: 3,
      dueDatetime: '2026-03-06 17:00:00',
      dueHasTime: 1,
      dueAsap: 0,
      isPublic: 0,
      parentId: null,
      depth: 0,
      tags: ['reading'],
    });
  });

  it('logs a pasted list, one created per task', async () => {
    await actions.createTasksBulkAction(board, [
      { title: 'trip', depth: 0, dueDate: null },
      { title: 'pack', depth: 1, dueDate: null },
    ]);
    const rows = log();
    expect(rows.map((e) => [e.title, e.kind, e.source, e.depth])).toEqual([
      ['trip', 'created', 'web', 0],
      ['pack', 'created', 'web', 1],
    ]);
    expect(rows[1].parentId).toBe(rows[0].taskId);
  });

  it('keeps the log when a task with subtasks and completions is deleted', async () => {
    const parent = await actions.createTaskAction(board, 'move');
    const child = await actions.createTaskAction(board, 'boxes', parent);
    await actions.toggleTaskCompletionAction(child, true, false);
    await actions.deleteTaskAction(parent);

    expect(await db.select().from(tasks)).toEqual([]);
    expect(await db.select().from(taskCompletions)).toEqual([]);
    const removed = log().filter((e) => e.kind === 'removed');
    expect(removed.map((e) => e.taskId).sort()).toEqual([parent, child].sort());
    expect(brief().filter(([, kind]) => kind !== 'removed')).toEqual([
      [parent, 'created', 'web'],
      [child, 'created', 'web'],
      [child, 'completed', 'web'],
    ]);
  });

  it('logs every task a list delete takes, and the restore', async () => {
    const id = await actions.createTaskAction(board, 'stray');
    // The last list can't be deleted.
    db.insert(taskBoards).values({ userId: env.userId, name: 'Other', orderIndex: 1 }).run();
    const snapshot = await actions.deleteBoardAction(board, null);
    await actions.restoreBoardAction(snapshot);
    expect(brief()).toEqual([
      [id, 'created', 'web'],
      [id, 'removed', 'web'],
      [id, 'restored', 'web'],
    ]);
    expect(log()[1].boardName).toBe('Inbox');
  });
});

it('logs each completion of a repeating task, with the deadline it had then', async () => {
  const id = await createTask(env.userId, TZ, board, 'Problem Set {n}', null, {
    dueDate: '2026-03-04',
    dueTime: '17:00',
    rrule: 'FREQ=WEEKLY;INTERVAL=1',
  });
  await db.update(tasks).set({ counterValue: 1 }).where(eq(tasks.id, id));
  await actions.toggleTaskCompletionAction(id, true, true);
  await actions.toggleTaskCompletionAction(id, true, true);

  const done = log().filter((e) => e.kind === 'completed');
  expect(done.map((e) => [e.title, e.dueDatetime, e.rrule])).toEqual([
    ['Problem Set 1', '2026-03-04 17:00:00', 'FREQ=WEEKLY;INTERVAL=1'],
    ['Problem Set 2', '2026-03-11 17:00:00', 'FREQ=WEEKLY;INTERVAL=1'],
  ]);
  // Rolled on, not closed, and both completions still in task_completions.
  expect((await db.select().from(taskCompletions)).length).toBe(2);
});

describe('Discord', () => {
  it('logs /tda, /tdc and /tdr', async () => {
    const text = 'call mom fri';
    const added = await addTodo(env.userId, TZ, text, parseTaskText(text, { now: Date.now(), timeZone: TZ }), false, 'discord');
    if (!added.ok) throw new Error('not added');
    const second = await createTask(env.userId, TZ, board, 'water plants', null, {}, 'discord');

    await completeTodo(env.userId, TZ, added.added.number);
    const [{ number }] = await db.select({ number: tasks.number }).from(tasks).where(eq(tasks.id, second));
    await removeTodo(env.userId, number!);

    expect(brief()).toEqual([
      [added.added.id, 'created', 'discord'],
      [second, 'created', 'discord'],
      [added.added.id, 'completed', 'discord'],
      [second, 'removed', 'discord'],
    ]);
    expect(log()[0].dueDatetime).toBe('2026-03-06 23:59:00');
  });

  it('logs the Complete button on a reminder DM', async () => {
    const id = await createTask(env.userId, TZ, board, 'pay rent');
    await actOnReminder(env.userId, TZ, id, 'complete', null);
    expect(brief()).toEqual([
      [id, 'created', null],
      [id, 'completed', 'discord'],
    ]);
  });
});

describe('MCP', () => {
  it('logs add, complete and remove from a token client as mcp', async () => {
    const { created } = await mcpCall(1, 'add_task', { title: 'groceries' });
    await mcpCall(1, 'complete_task', { id: created.id });
    await mcpCall(1, 'complete_task', { id: created.id, completed: false });
    await mcpCall(1, 'remove_task', { id: created.id });
    expect(brief()).toEqual([
      [created.id, 'created', 'mcp'],
      [created.id, 'completed', 'mcp'],
      [created.id, 'uncompleted', 'mcp'],
      [created.id, 'removed', 'mcp'],
    ]);
  });

  it('logs from_duet as duet and Claude in Discord as claude', async () => {
    const duet = (await mcpCall(1, 'add_task', { title: 'follow up', from_duet: true })).created;
    const claude = (await mcpCall(null, 'add_task', { title: 'book flights' })).created;
    await mcpCall(null, 'remove_task', { id: claude.id });
    expect(brief()).toEqual([
      [duet.id, 'created', 'duet'],
      [claude.id, 'created', 'claude'],
      [claude.id, 'removed', 'claude'],
    ]);
    expect(log()[0].tags).toEqual(['duet']);
  });
});
