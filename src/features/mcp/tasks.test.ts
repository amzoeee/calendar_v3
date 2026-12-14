import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

// The task tools through a real McpServer and client, against an in-memory
// database built from the migrations. The caller is in New York; the database
// keeps Pacific wall clock.

const env = vi.hoisted(() => {
  process.env.DATABASE_PATH = ':memory:';
  return { userId: 0, tokenId: 0 };
});
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const { db } = await import('@/db');
const { applyMigrations } = await import('@/db/migrate');
const { asc, eq } = await import('drizzle-orm');
const { mcpTokens, tags, taskBoards, taskCompletions, taskEvents, taskTags, tasks, users } = await import('@/db/schema');
const { buildMcpServer } = await import('./server');

const TZ = 'America/New_York';
let inbox: number;
let later: number;
let tagId: number;

async function call(name: string, args: Record<string, unknown> = {}) {
  const server = buildMcpServer({ tokenId: env.tokenId, userId: env.userId, username: 'kabir', timeZone: TZ });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientSide);
  const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  await client.close();
  if (res.isError) throw new Error(res.content[0].text);
  return JSON.parse(res.content[0].text);
}

beforeAll(() => {
  applyMigrations();
  env.userId = db.insert(users).values({ username: 'kabir', passwordHash: 'x' }).returning().get().id;
  env.tokenId = db
    .insert(mcpTokens)
    .values({ userId: env.userId, name: 'bot', tokenHash: 'h', tokenPrefix: 'calmcp_abcd', timeZone: TZ })
    .returning()
    .get().id;
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Wednesday 2026-03-04, 10:00 in New York.
  vi.setSystemTime(new Date('2026-03-04T15:00:00Z'));
  await db.delete(taskEvents);
  await db.delete(taskCompletions);
  await db.delete(taskTags);
  await db.delete(tasks);
  await db.delete(taskBoards);
  await db.delete(tags);
  later = db.insert(taskBoards).values({ userId: env.userId, name: 'Later', orderIndex: 2 }).returning().get().id;
  inbox = db.insert(taskBoards).values({ userId: env.userId, name: 'Inbox', orderIndex: 1, isDefault: 1 }).returning().get().id;
  tagId = db.insert(tags).values({ userId: env.userId, name: 'Reading', color: '#ffffff', scope: 'task', orderIndex: 1 }).returning().get().id;
});

it('get_account and list_boards', async () => {
  expect(await call('get_account')).toMatchObject({ user_id: env.userId, username: 'kabir', timezone: TZ });
  expect((await call('list_boards')).boards).toEqual([
    { id: inbox, name: 'Inbox', is_default: true, sort_mode: 'manual', order_index: 1 },
    { id: later, name: 'Later', is_default: false, sort_mode: 'manual', order_index: 2 },
  ]);
});

describe('add_task', () => {
  it('adds to the default board with a due, reminder, repeat and tags, in the caller\'s timezone', async () => {
    const { task } = await call('add_task', {
      title: 'essay',
      notes: 'draft first',
      tags: ['reading'],
      due: '2026-03-06',
      remind: { offset_days: 1, time_of_day: '09:00' },
      repeat: 'FREQ=WEEKLY;INTERVAL=1',
      starred: true,
    });
    expect(task).toMatchObject({
      title: 'essay',
      notes: 'draft first',
      board_id: inbox,
      board: 'Inbox',
      parent_id: null,
      depth: 0,
      tags: [{ id: tagId, name: 'Reading' }],
      due: '2026-03-06',
      due_has_time: false,
      asap: false,
      overdue: false,
      repeat: 'FREQ=WEEKLY;INTERVAL=1',
      repeat_text: 'Every week',
      remind_at: '2026-03-05T09:00-05:00',
      remind: { offset_minutes: null, offset_days: 1, time_of_day: '09:00', active: true },
      starred: true,
      completed_at: null,
    });
    // Set by SQLite's own clock (UTC), which fake timers don't reach.
    expect(task.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}-0[45]:00$/);
    // Stored as Pacific wall clock: the end of the day in New York.
    expect(db.select().from(tasks).get()!.dueDatetime).toBe('2026-03-06 20:59:00');
  });

  it('returns the open task with the same title instead, with if_new', async () => {
    const { task } = await call('add_task', { title: 'Call Mom' });
    const again = await call('add_task', { title: '  call   mom ', if_new: true });
    expect(again).toMatchObject({ existing: { id: task.id } });
    expect(again.task).toBeUndefined();
    expect(db.select().from(tasks).all()).toHaveLength(1);
  });

  it('refuses a repeat without a due, and a reminder in the wrong shape', async () => {
    await expect(call('add_task', { title: 'x', repeat: 'FREQ=DAILY' })).rejects.toThrow('needs a due date');
    await expect(call('add_task', { title: 'x', due: '2026-03-06T17:00', remind: { offset_days: 1 } })).rejects.toThrow('offset_minutes');
    await expect(call('add_task', { title: 'x', tags: ['nope'] })).rejects.toThrow('No tag named "nope"');
    expect(db.select().from(tasks).all()).toEqual([]);
  });
});

it('list_tasks goes board by board, subtasks under their parent, and adds recent completions on request', async () => {
  const a = (await call('add_task', { title: 'a', board_id: later })).task.id;
  const b = (await call('add_task', { title: 'b' })).task.id;
  const c = (await call('add_task', { title: 'c' })).task.id; // new top-level tasks go first
  const sub = (await call('add_task', { title: 'c.1', parent_id: c })).task.id;
  const done = (await call('add_task', { title: 'done' })).task.id;
  await call('complete_task', { id: done });

  const ids = async (args: Record<string, unknown> = {}) => (await call('list_tasks', args)).tasks.map((t: { id: number }) => t.id);
  expect(await ids()).toEqual([c, sub, b, a]);
  expect(await ids({ include_subtasks: false })).toEqual([c, b, a]);
  expect(await ids({ board_id: later })).toEqual([a]);
  expect(await ids({ completed_since: '2026-03-04' })).toEqual([done, c, sub, b, a]);
  expect(await ids({ completed_since: '2026-03-05' })).toEqual([c, sub, b, a]);
});

it('update_task changes fields, moves and reparents, and clears with null', async () => {
  const parent = (await call('add_task', { title: 'trip' })).task.id;
  const id = (await call('add_task', { title: 'pack', due: '2026-03-06T17:00', remind: { offset_minutes: 30 } })).task.id;

  let { task } = await call('update_task', { id, title: 'pack bags', tag_ids: [tagId], parent_id: parent });
  expect(task).toMatchObject({ title: 'pack bags', parent_id: parent, depth: 1, tags: [{ id: tagId, name: 'Reading' }] });
  expect(task).toMatchObject({ due: '2026-03-06T17:00-05:00', remind_at: '2026-03-06T16:30-05:00' });

  // A new due keeps a reminder that still fits it.
  ({ task } = await call('update_task', { id, due: '2026-03-07T08:00' }));
  expect(task).toMatchObject({ due: '2026-03-07T08:00-05:00', remind_at: '2026-03-07T07:30-05:00' });

  // board_id alone moves it to the top level of that board.
  ({ task } = await call('update_task', { id, board_id: later, due: null }));
  expect(task).toMatchObject({ board_id: later, parent_id: null, depth: 0, due: null, remind: null, remind_at: null });

  await expect(call('update_task', { id, repeat: 'FREQ=DAILY' })).rejects.toThrow('deadline before it can repeat');
  await expect(call('update_task', { id })).rejects.toThrow('Nothing to change');
});

describe('complete_task on a repeating task', () => {
  it('returns the completed occurrence and the next one, and uncomplete_task undoes it once', async () => {
    const id = (await call('add_task', { title: 'water plants', due: '2026-03-04T18:00', repeat: 'FREQ=WEEKLY;INTERVAL=1' })).task.id;

    const done = await call('complete_task', { id });
    expect(done.task).toMatchObject({ id, due: '2026-03-04T18:00-05:00', completed_at: '2026-03-04T10:00-05:00' });
    expect(done.next).toMatchObject({ id, due: '2026-03-11T18:00-04:00', completed_at: null });
    expect(typeof done.completion_id).toBe('string');

    const undone = await call('uncomplete_task', { id, completion_id: done.completion_id });
    expect(undone.task).toMatchObject({ due: '2026-03-04T18:00-05:00', completed_at: null });
    expect(db.select().from(taskCompletions).all()).toEqual([]);
    await expect(call('uncomplete_task', { id, completion_id: done.completion_id })).rejects.toThrow('already undone');
  });

  it('unticks a plain task without a completion_id', async () => {
    const id = (await call('add_task', { title: 'groceries' })).task.id;
    const done = await call('complete_task', { id });
    expect(done.next).toBeUndefined();
    expect(done.task.completed_at).not.toBeNull();
    expect((await call('uncomplete_task', { id })).task.completed_at).toBeNull();
  });
});

it('delete_task and restore_tasks round-trip a task with its subtask', async () => {
  const parent = (await call('add_task', { title: 'move', tag_ids: [tagId] })).task.id;
  const child = (await call('add_task', { title: 'boxes', parent_id: parent })).task.id;
  const { deleted, snapshot } = await call('delete_task', { id: parent });
  expect(deleted.sort()).toEqual([parent, child].sort());
  expect(db.select().from(tasks).all()).toEqual([]);

  // Through JSON and back, as a client would hold it.
  const { restored } = await call('restore_tasks', { snapshot: JSON.parse(JSON.stringify(snapshot)) });
  expect(restored.sort()).toEqual([parent, child].sort());
  expect((await call('get_task', { id: child })).task).toMatchObject({ title: 'boxes', parent_id: parent });
  expect((await call('get_task', { id: parent })).task.tags).toEqual([{ id: tagId, name: 'Reading' }]);
});

it('logs every change as mcp with the token, and get_task_activity reads it back', async () => {
  const a = (await call('add_task', { title: 'a', tag_ids: [tagId], due: '2026-03-03' })).task.id;
  const b = (await call('add_task', { title: 'b', board_id: later })).task.id;
  vi.setSystemTime(new Date('2026-03-05T17:00:00Z'));
  await call('complete_task', { id: b });
  await call('update_task', { id: a, title: 'a2' });
  await call('update_task', { id: a, starred: true }); // not one of the logged changes
  const { snapshot } = await call('delete_task', { id: b });
  await call('restore_tasks', { snapshot });

  const rows = db.select().from(taskEvents).orderBy(asc(taskEvents.id)).all();
  expect(rows.map((r) => [r.taskId, r.kind, r.source, r.tokenId])).toEqual([
    [a, 'created', 'mcp', env.tokenId],
    [b, 'created', 'mcp', env.tokenId],
    [b, 'completed', 'mcp', env.tokenId],
    [a, 'updated', 'mcp', env.tokenId],
    [b, 'deleted', 'mcp', env.tokenId],
    [b, 'restored', 'mcp', env.tokenId],
  ]);

  const byDay = await call('get_task_activity', { start: '2026-03-01', end: '2026-03-08' });
  expect(byDay.events[0]).toEqual({ at: '2026-03-04T10:00-05:00', kind: 'created', task_id: a, title: 'a', board: 'Inbox', tags: ['Reading'], source: 'mcp' });
  expect(byDay.totals).toEqual({ created: 2, completed: 1, uncompleted: 0, deleted: 1, restored: 1, updated: 1 });
  expect(byDay.groups).toEqual([
    { key: '2026-03-04', created: 2, completed: 0, uncompleted: 0, deleted: 0 },
    { key: '2026-03-05', created: 0, completed: 1, uncompleted: 0, deleted: 1 },
  ]);
  // b waited 26 hours; a is open and was due on the 3rd.
  expect(byDay).toMatchObject({ open_now: 1, overdue_now: 1, avg_completion_hours: 26 });

  const byTag = await call('get_task_activity', { start: '2026-03-01', end: '2026-03-08', group_by: 'tag' });
  expect(byTag.groups.map((g: { key: string; created: number }) => [g.key, g.created])).toEqual([
    ['(no tag)', 1],
    ['Reading', 1],
  ]);
  const thatDay = await call('get_task_activity', { start: '2026-03-05', end: '2026-03-05T13:00' });
  expect(thatDay.events.map((e: { kind: string }) => e.kind)).toEqual(['completed', 'updated', 'deleted', 'restored']);
});

it('a tool error comes back as a readable error result', async () => {
  await expect(call('get_task', { id: 999 })).rejects.toThrow('No task with id 999.');
  await expect(call('complete_task', { id: 999 })).rejects.toThrow('No task with id 999.');
});

it('does not touch another user\'s tasks', async () => {
  const other = db.insert(users).values({ username: 'someone', passwordHash: 'x' }).returning().get().id;
  const board = db.insert(taskBoards).values({ userId: other, name: 'Theirs', orderIndex: 1 }).returning().get().id;
  const theirs = db.insert(tasks).values({ userId: other, boardId: board, orderIndex: 0, title: 'secret' }).returning().get().id;
  await expect(call('get_task', { id: theirs })).rejects.toThrow('No task');
  await expect(call('delete_task', { id: theirs })).rejects.toThrow('Task not found');
  await expect(call('add_task', { title: 'x', board_id: board })).rejects.toThrow('Board not found');
  expect(db.select().from(tasks).where(eq(tasks.id, theirs)).get()).toBeDefined();
  db.delete(tasks).where(eq(tasks.id, theirs)).run();
  db.delete(taskBoards).where(eq(taskBoards.id, board)).run();
});

describe('review fixes', () => {
  it('update_task that fails on the board saves nothing', async () => {
    const { task } = await call('add_task', { title: 'Old', tag_ids: [tagId] });
    await expect(call('update_task', { id: task.id, title: 'New', tag_ids: [], board_id: 9999 })).rejects.toThrow('Board not found');
    expect((await call('get_task', { id: task.id })).task).toMatchObject({ title: 'Old', tags: [{ id: tagId, name: 'Reading' }] });
  });

  it('a completion can be undone only once, and only through its own task', async () => {
    const parent = (await call('add_task', { title: 'move' })).task.id;
    const child = (await call('add_task', { title: 'boxes', parent_id: parent })).task.id;
    const first = await call('complete_task', { id: parent });
    await expect(call('uncomplete_task', { id: child, completion_id: first.completion_id })).rejects.toThrow('another task');
    await call('uncomplete_task', { id: parent, completion_id: first.completion_id });
    await expect(call('uncomplete_task', { id: parent, completion_id: first.completion_id })).rejects.toThrow('already undone');

    // Completed again: the old id must not undo the new completion either.
    await call('complete_task', { id: parent });
    await expect(call('uncomplete_task', { id: parent, completion_id: first.completion_id })).rejects.toThrow('already undone');
    expect(db.select().from(taskCompletions).all().map((c) => c.taskId).sort()).toEqual([parent, child].sort());
  });

  it('takes only tags the tasks page shows', async () => {
    const eventOnly = db.insert(tags).values({ userId: env.userId, name: 'Gym', color: '#ffffff', scope: 'event', orderIndex: 2 }).returning().get().id;
    const archived = db
      .insert(tags)
      .values({ userId: env.userId, name: 'reading', color: '#ffffff', scope: 'both', isArchived: 1, orderIndex: 0 })
      .returning()
      .get().id;
    await expect(call('add_task', { title: 'x', tag_ids: [eventOnly] })).rejects.toThrow('"Gym" can\'t go on a task: it is for events only');
    await expect(call('add_task', { title: 'x', tag_ids: [archived] })).rejects.toThrow('it is archived');
    await expect(call('add_task', { title: 'x', tags: ['gym'] })).rejects.toThrow('for events only');
    await expect(call('add_task', { title: 'x', tag_ids: [424242] })).rejects.toThrow('No tag with id 424242');
    // "reading" matches the archived tag exactly, but the usable "Reading" wins.
    expect((await call('add_task', { title: 'x', tags: ['reading'] })).task.tags).toEqual([{ id: tagId, name: 'Reading' }]);
  });

  it('restore_tasks ignores rows that don\'t go back in as the caller\'s', async () => {
    const other = db.insert(users).values({ username: 'other', passwordHash: 'x' }).returning().get().id;
    const theirBoard = db.insert(taskBoards).values({ userId: other, name: 'Theirs', orderIndex: 1 }).returning().get().id;
    const theirs = db.insert(tasks).values({ userId: other, boardId: theirBoard, orderIndex: 0, title: 'secret' }).returning().get().id;
    const row = (id: number, extra = {}) => ({ id, userId: env.userId, boardId: inbox, parentId: null, depth: 0, orderIndex: 0, title: 'forged', ...extra });
    try {
      // Their task's id: the insert is skipped, so no tag or completion may land on it.
      const { restored } = await call('restore_tasks', {
        snapshot: {
          tasks: [row(theirs)],
          taskTags: [{ taskId: theirs, tagId }],
          completions: [{ id: 900, userId: env.userId, taskId: theirs, completedAt: '2026-03-01 10:00:00', titleSnapshot: 'x', dueSnapshot: null, asapSnapshot: 0 }],
        },
      });
      expect(restored).toEqual([]);
      expect(db.select().from(taskTags).where(eq(taskTags.taskId, theirs)).all()).toEqual([]);
      expect(db.select().from(taskCompletions).where(eq(taskCompletions.taskId, theirs)).all()).toEqual([]);

      // A parent that is someone else's task.
      await expect(
        call('restore_tasks', { snapshot: { tasks: [row(777, { parentId: theirs, depth: 1 })], taskTags: [], completions: [] } }),
      ).rejects.toThrow('parent task has been deleted');
      // Someone else's board.
      await expect(
        call('restore_tasks', { snapshot: { tasks: [row(778, { boardId: theirBoard })], taskTags: [], completions: [] } }),
      ).rejects.toThrow('list has been deleted');
      expect(db.select().from(tasks).where(eq(tasks.userId, env.userId)).all()).toEqual([]);
    } finally {
      db.delete(tasks).where(eq(tasks.id, theirs)).run();
      db.delete(taskBoards).where(eq(taskBoards.id, theirBoard)).run();
    }
  });
});

describe('tagging an existing task', () => {
  it('list_tags includes each tag\'s id', async () => {
    expect((await call('list_tags')).tags).toEqual([{ id: tagId, name: 'Reading', color: '#ffffff', scope: 'task' }]);
  });

  it('update_task takes tag names, by the same rules as add_task, but not with tag_ids', async () => {
    const { task } = await call('add_task', { title: 'essay' });
    expect((await call('update_task', { id: task.id, tags: ['#reading'] })).task.tags).toEqual([{ id: tagId, name: 'Reading' }]);
    expect((await call('update_task', { id: task.id, tags: [] })).task.tags).toEqual([]);
    await expect(call('update_task', { id: task.id, tags: ['nope'] })).rejects.toThrow('No tag named "nope"');
    await expect(call('update_task', { id: task.id, tags: ['Reading'], tag_ids: [tagId] })).rejects.toThrow('not both');
    expect((await call('get_task', { id: task.id })).task.tags).toEqual([]);
  });
});
