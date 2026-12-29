import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The task core through the web actions, against a real (in-memory) database
// built from the migrations: repeat rolling, delete and restore, and the
// activity log each of them writes. The MCP side is in features/mcp/tasks.test.ts.

const env = vi.hoisted(() => {
  process.env.DATABASE_PATH = ':memory:';
  return { userId: 0 };
});
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/lib/auth', () => ({ requireAuth: async () => ({ userId: env.userId }) }));
vi.mock('@/lib/server-timezone', () => ({ getViewerTimeZone: async () => 'America/Los_Angeles' }));

const { db } = await import('@/db');
const { applyMigrations } = await import('@/db/migrate');
const { asc, eq } = await import('drizzle-orm');
const schema = await import('@/db/schema');
const { tags, taskBoards, taskCompletions, taskEvents, taskTags, tasks, users } = schema;
const actions = await import('./actions');
const { updateTask } = await import('./core');
const { WEB } = await import('./events');

let board: number;
let tagId: number;

const log = () => db.select().from(taskEvents).orderBy(asc(taskEvents.id)).all();
const brief = () => log().map((e) => [e.taskId, e.kind, e.source]);
const task = (id: number) => db.select().from(tasks).where(eq(tasks.id, id)).get()!;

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
  board = db.insert(taskBoards).values({ userId: env.userId, name: 'Inbox', isDefault: 1, orderIndex: 1 }).returning().get().id;
  tagId = db.insert(tags).values({ userId: env.userId, name: 'reading', color: '#ffffff', scope: 'task', orderIndex: 1 }).returning().get().id;
});

describe('a repeating task', () => {
  it('rolls on when completed, and undo puts the due, counter and reminder back', async () => {
    const id = await actions.createTaskAction(board, 'Problem Set {n}', null, {
      dueDate: '2026-03-04',
      dueTime: '17:00',
      remindOffsetMinutes: 30,
    });
    await actions.setTaskRecurrenceAction(id, 'FREQ=WEEKLY;INTERVAL=1', 1, null);

    const { changed, rolled } = await actions.toggleTaskCompletionAction(id, true, true);
    expect(task(id)).toMatchObject({
      completedAt: null,
      dueDatetime: '2026-03-12 00:00:00',
      counterValue: 2,
      remindAt: '2026-03-11 23:30:00',
    });
    expect(db.select().from(taskCompletions).all()).toMatchObject([
      { taskId: id, titleSnapshot: 'Problem Set 1', dueSnapshot: '2026-03-05 01:00:00', completedAt: '2026-03-04 15:00:00' },
    ]);

    await actions.setTaskCompletionAction(changed, false, rolled);
    expect(task(id)).toMatchObject({ dueDatetime: '2026-03-05 01:00:00', counterValue: 1, remindAt: '2026-03-05 00:30:00' });
    expect(db.select().from(taskCompletions).all()).toEqual([]);

    // Numbering it changed the title it shows ("Problem Set 1"), so that is logged.
    expect(brief()).toEqual([
      [id, 'created', 'web'],
      [id, 'updated', 'web'],
      [id, 'completed', 'web'],
      [id, 'uncompleted', 'web'],
    ]);
    // The completion is logged with the deadline that was met, not the next one.
    expect(log()[2].snapshot).toMatchObject({ title: 'Problem Set 1', due: '2026-03-05 01:00:00', repeat: 'FREQ=WEEKLY;INTERVAL=1' });
  });
});

describe('delete and restore', () => {
  it('puts back a task with its subtask, tags and completions, and logs both ways', async () => {
    const parent = await actions.createTaskAction(board, 'move', null, { tagIds: [tagId] });
    const child = await actions.createTaskAction(board, 'boxes', parent);
    await actions.toggleTaskCompletionAction(child, true, false);

    const snapshot = await actions.deleteTaskAction(parent);
    expect(db.select().from(tasks).all()).toEqual([]);
    expect(db.select().from(taskCompletions).all()).toEqual([]);

    expect(await actions.restoreTasksAction(snapshot)).toEqual({});
    expect(task(child)).toMatchObject({ parentId: parent, depth: 1 });
    expect(task(child).completedAt).not.toBeNull();
    expect(db.select().from(taskTags).all()).toEqual([{ taskId: parent, tagId }]);
    expect(db.select().from(taskCompletions).all()).toHaveLength(1);

    // A second restore of the same snapshot changes nothing and logs nothing.
    await actions.restoreTasksAction(snapshot);
    expect(brief().map(([id, kind]) => `${kind} ${id === parent ? 'parent' : 'child'}`)).toEqual([
      'created parent',
      'created child',
      'completed child',
      'deleted parent',
      'deleted child',
      'restored parent',
      'restored child',
    ]);
    expect(log()[0].snapshot).toEqual({
      title: 'move',
      board_id: board,
      board: 'Inbox',
      tags: ['reading'],
      due: null,
      due_has_time: false,
      repeat: null,
      starred: false,
    });
  });
});

describe('updates', () => {
  it('changes nothing when any part of a patch is refused', async () => {
    const parent = await actions.createTaskAction(board, 'trip', null, { tagIds: [tagId] });
    const child = await actions.createTaskAction(board, 'pack', parent);
    const other = await actions.createTaskAction(board, 'other');
    const sub = await actions.createTaskAction(board, 'other.1', other);
    const unchanged = () => [task(parent), db.select().from(taskTags).all(), log().length];
    const before = unchanged();
    const tz = 'America/Los_Angeles';

    const refused: [Parameters<typeof updateTask>[3], string][] = [
      [{ title: 'New', tagIds: [], boardId: 9999 }, 'Board not found'],
      [{ title: 'New', tagIds: [], move: { boardId: 9999, parentId: null, siblingIds: [] } }, 'List not found'],
      [{ title: 'New', tagIds: [], move: { boardId: board, parentId: child, siblingIds: [] } }, 'nested inside itself'],
      // Its own subtask would end up two levels deep.
      [{ title: 'New', tagIds: [], move: { boardId: board, parentId: other, siblingIds: [] } }, 'deeper than allowed'],
      [{ title: 'New', tagIds: [], move: { boardId: board, parentId: sub, siblingIds: [] } }, 'deeper than allowed'],
      [
        {
          title: 'New',
          tagIds: [],
          schedule: { dueDate: '2026-03-10', dueTime: '17:00', remindOffsetMinutes: -5, remindOffsetDays: null, remindTimeOfDay: null },
        },
        'Reminder offset',
      ],
    ];
    for (const [patch, message] of refused) {
      await expect(updateTask(env.userId, tz, parent, patch, WEB)).rejects.toThrow(message);
      expect(unchanged()).toEqual(before);
    }
  });

  it('logs title, due, board and tag changes, and nothing for notes or a star', async () => {
    const other = db.insert(taskBoards).values({ userId: env.userId, name: 'Later', orderIndex: 2 }).returning().get().id;
    const parent = await actions.createTaskAction(board, 'trip');
    const child = await actions.createTaskAction(board, 'pack', parent);

    await actions.updateTaskAction(parent, { title: 'trip to Oslo' });
    await actions.updateTaskAction(parent, { description: 'book early' });
    await actions.setTaskStarredAction(parent, true);
    await actions.setTaskTagsAction(parent, [tagId]);
    await actions.setTaskScheduleAction(parent, {
      dueDate: '2026-03-10',
      dueTime: null,
      remindOffsetMinutes: null,
      remindOffsetDays: 1,
      remindTimeOfDay: '09:00',
    });
    await actions.moveTaskToBoardAction(parent, other);

    expect(task(parent)).toMatchObject({ dueDatetime: '2026-03-11 06:59:00', remindAt: '2026-03-09 16:00:00', boardId: other });
    expect(brief().slice(2)).toEqual([
      [parent, 'updated', 'web'],
      [parent, 'updated', 'web'],
      [parent, 'updated', 'web'],
      [parent, 'updated', 'web'],
      [child, 'updated', 'web'],
    ]);
    expect(log().at(-1)!.snapshot).toMatchObject({ board: 'Later', board_id: other });
  });
});

describe('the migration backfill', () => {
  it('logs a created event per task and a completed event per completion', () => {
    const folder = path.join(process.cwd(), 'drizzle');
    const journal = JSON.parse(fs.readFileSync(path.join(folder, 'meta/_journal.json'), 'utf8'));
    const last = journal.entries.findIndex((e: { tag: string }) => e.tag === '0015_task_events');

    // Bring a fresh database up to just before the activity log.
    const before = fs.mkdtempSync(path.join(os.tmpdir(), 'task-events-'));
    try {
      fs.mkdirSync(path.join(before, 'meta'));
      const entries = journal.entries.slice(0, last);
      fs.writeFileSync(path.join(before, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
      for (const e of entries) fs.copyFileSync(path.join(folder, `${e.tag}.sql`), path.join(before, `${e.tag}.sql`));

      const sqlite = new Database(':memory:');
      const old = drizzle(sqlite, { schema });
      migrate(old, { migrationsFolder: before });

      const user = old.insert(users).values({ username: 'a', passwordHash: 'x' }).returning().get().id;
      const b = old.insert(taskBoards).values({ userId: user, name: 'Inbox', orderIndex: 1 }).returning().get().id;
      const t = old.insert(tags).values({ userId: user, name: 'home', color: '#ffffff', orderIndex: 1 }).returning().get().id;
      // Created in summer (PDT) and winter (PST). created_at is UTC, the rest
      // Pacific until migration 0016.
      const summer = old
        .insert(tasks)
        .values({ userId: user, boardId: b, orderIndex: 0, title: 'Set {n}', counterValue: 3, rrule: 'FREQ=DAILY', createdAt: '2026-07-01 19:00:00' })
        .returning()
        .get().id;
      const winter = old
        .insert(tasks)
        .values({ userId: user, boardId: b, orderIndex: 1, title: 'rent', dueDatetime: '2026-02-01 23:59:00', isStarred: 1, createdAt: '2026-01-10 20:00:00' })
        .returning()
        .get().id;
      old.insert(taskTags).values({ taskId: winter, tagId: t }).run();
      old
        .insert(taskCompletions)
        .values({ userId: user, taskId: winter, completedAt: '2026-01-31 18:00:00', titleSnapshot: 'rent', dueSnapshot: '2026-02-01 23:59:00' })
        .run();

      migrate(old, { migrationsFolder: folder });
      const rows = old.select().from(taskEvents).orderBy(asc(taskEvents.id)).all();
      expect(rows.map((r) => [r.taskId, r.kind, r.source, r.at])).toEqual([
        [winter, 'created', null, '2026-01-10 20:00:00'],
        [winter, 'completed', null, '2026-02-01 02:00:00'],
        [summer, 'created', null, '2026-07-01 19:00:00'],
      ]);
      expect(rows[1].snapshot).toEqual({
        title: 'rent',
        board_id: b,
        board: 'Inbox',
        tags: ['home'],
        due: '2026-02-02 07:59:00',
        due_has_time: false,
        repeat: null,
        starred: true,
      });
      expect(rows[2].snapshot).toMatchObject({ title: 'Set 3', tags: [], repeat: 'FREQ=DAILY', starred: false });
      sqlite.close();
    } finally {
      fs.rmSync(before, { recursive: true, force: true });
    }
  });
});
