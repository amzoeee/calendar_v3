// Public and private tasks against a real, migrated SQLite database: the
// Settings default, switching visibility, what the lists carry, and the home
// channel a /link code brings with it.

import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Before anything opens the database, so it opens a fresh one.
const env = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'todos-test-'));
  process.env.DATABASE_PATH = join(dir, 'test.db');
  return { dir, userId: 0 };
});

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/lib/auth', () => ({ requireAuth: async () => ({ userId: env.userId }) }));
vi.mock('@/lib/server-timezone', () => ({ getViewerTimeZone: async () => 'America/Los_Angeles' }));
vi.mock('@/lib/usage', () => ({ track: () => {} }));

import { db } from '@/db';
import { applyMigrations } from '@/db/migrate';
import { discordLinks, tasks, users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { createTask } from '@/features/tasks/server/core';
import {
  createTaskAction,
  createTasksBulkAction,
  setNewTasksPublicAction,
  setTaskPublicAction,
} from '@/features/tasks/server/actions';
import { ensureDefaultBoard, getNewTasksPublic } from '@/features/tasks/server/queries';
import { acknowledgePins, addTodo, completeTodo, letterFor, listStalePins, listTodos, setTodoPublic, uncompleteTodo } from './discord-todos';
import { createLinkCode, redeemLinkCode, setReminder } from './discord-link';
import { parseTaskText } from './task-text';

const TZ = 'America/Los_Angeles';
let board = 0;

/** /tda's fixed-rules reading, which addTodo takes alongside the text. */
const add = (text: string, isPublic?: boolean) =>
  addTodo(env.userId, TZ, text, parseTaskText(text, { now: Date.now(), timeZone: TZ }), isPublic);

const isPublicOf = async (id: number) =>
  (await db.select({ isPublic: tasks.isPublic }).from(tasks).where(eq(tasks.id, id)))[0].isPublic;

beforeAll(async () => {
  applyMigrations();
  const [user] = await db.insert(users).values({ username: 'kabir', passwordHash: 'x' }).returning({ id: users.id });
  env.userId = user.id;
  board = await ensureDefaultBoard(user.id);
});

afterAll(() => fs.rmSync(env.dir, { recursive: true, force: true }));

describe('new tasks from the web app', () => {
  it('are private until Settings says public', async () => {
    expect(await getNewTasksPublic(env.userId)).toBe(false);
    expect(await isPublicOf(await createTaskAction(board, 'quiet'))).toBe(0);

    await setNewTasksPublicAction(true);
    expect(await getNewTasksPublic(env.userId)).toBe(true);
    expect(await isPublicOf(await createTaskAction(board, 'loud'))).toBe(1);
    await createTasksBulkAction(board, [{ title: 'pasted', depth: 0, dueDate: null }]);
    const [pasted] = await db.select({ isPublic: tasks.isPublic }).from(tasks).where(eq(tasks.title, 'pasted'));
    expect(pasted.isPublic).toBe(1);

    await setNewTasksPublicAction(false);
  });

  it('take the composer’s choice over the default', async () => {
    expect(await isPublicOf(await createTaskAction(board, 'chosen', null, { isPublic: true }))).toBe(1);
  });
});

it('makes a task from any other path (MCP, a later /claude) private unless asked', async () => {
  expect(await isPublicOf(await createTask(env.userId, TZ, board, 'from elsewhere'))).toBe(0);
  expect(await isPublicOf(await createTask(env.userId, TZ, board, 'asked', null, { isPublic: true }))).toBe(1);
});

describe('Discord tasks', () => {
  it('adds a typed tda public and a /tda private, and lists which is which', async () => {
    const typed = await add('gym tom', true);
    const slash = await add('therapy tom');
    expect(typed.ok && typed.added.isPublic).toBe(true);
    expect(slash.ok && slash.added.isPublic).toBe(false);

    const list = await listTodos(env.userId, TZ);
    expect(list.find((t) => t.title === 'gym')?.isPublic).toBe(true);
    expect(list.find((t) => t.title === 'therapy')?.isPublic).toBe(false);
  });

  it('switches a task either way by number, and from the web', async () => {
    const list = await listTodos(env.userId, TZ);
    const therapy = list.find((t) => t.title === 'therapy')!;

    expect(await setTodoPublic(env.userId, therapy.number!, true)).toEqual({ title: 'therapy' });
    expect((await listTodos(env.userId, TZ)).find((t) => t.id === therapy.id)?.isPublic).toBe(true);

    await setTaskPublicAction(therapy.id, false);
    expect((await listTodos(env.userId, TZ)).find((t) => t.id === therapy.id)?.isPublic).toBe(false);

    expect(await setTodoPublic(env.userId, 999, true)).toBeNull();
  });

  it('keeps a ticked-off public task marked public on its struck-through line', async () => {
    const gym = (await listTodos(env.userId, TZ)).find((t) => t.title === 'gym')!;
    await completeTodo(env.userId, TZ, gym.number!);
    const struck = (await listTodos(env.userId, TZ)).find((t) => t.id === gym.id);
    expect(struck).toMatchObject({ done: true, isPublic: true, number: null });
  });
});

describe('tdu', () => {
  it('letters run a..z, then aa, ab', () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(letterFor)).toEqual(['a', 'b', 'z', 'aa', 'ab', 'az', 'ba']);
  });

  it('letters today’s ticked-off tasks in order, and reopens by letter or the latest', async () => {
    for (const title of ['essay', 'laundry', 'call mom']) await add(title);
    const open = await listTodos(env.userId, TZ);
    for (const title of ['essay', 'laundry', 'call mom']) {
      await completeTodo(env.userId, TZ, open.find((t) => t.title === title)!.number!);
    }
    const list = await listTodos(env.userId, TZ);
    // Ticked-off tasks sit below every open one, in the order they were ticked.
    const firstDone = list.findIndex((t) => t.done);
    expect(list.slice(firstDone).every((t) => t.done)).toBe(true);
    expect(list.slice(firstDone).map((t) => t.letter)).toEqual(['a', 'b', 'c', 'd']);
    const struck = list.filter((t) => t.done);
    const letterOf = (title: string) => struck.find((t) => t.title === title)?.letter;
    // gym was ticked earlier in this file, so it's a.
    expect([letterOf('gym'), letterOf('essay'), letterOf('laundry'), letterOf('call mom')]).toEqual(['a', 'b', 'c', 'd']);

    const byLetter = await uncompleteTodo(env.userId, TZ, 'C');
    expect(byLetter).toMatchObject({ ok: true, title: 'laundry' });
    const latest = await uncompleteTodo(env.userId, TZ, null);
    expect(latest).toMatchObject({ ok: true, title: 'call mom' });

    const after = await listTodos(env.userId, TZ);
    const laundry = after.find((t) => t.title === 'laundry')!;
    expect(laundry.done).toBeUndefined();
    expect(laundry.number).toBe(byLetter.ok ? byLetter.number : -1);
    expect(after.filter((t) => t.done).map((t) => [t.letter, t.title])).toEqual([['a', 'gym'], ['b', 'essay']]);
    expect(await uncompleteTodo(env.userId, TZ, 'q')).toEqual({ ok: false, error: 'no_letter' });
  });

  it('won’t reopen a repeating task that already moved on', async () => {
    await add('water plants every day');
    const plants = (await listTodos(env.userId, TZ)).find((t) => t.title === 'water plants')!;
    await completeTodo(env.userId, TZ, plants.number!);
    expect(await uncompleteTodo(env.userId, TZ, null)).toEqual({ ok: false, error: 'repeats', title: 'water plants' });
  });
});

describe('the home channel and the pinned lists', () => {
  const linkRow = async () =>
    (await db.select().from(discordLinks).where(eq(discordLinks.discordUserId, '4242')))[0];

  it('comes from the channel /link was run in', async () => {
    const { code } = await createLinkCode('4242', 'kabir', 'chan-1');
    await redeemLinkCode(code, env.userId, TZ);
    expect((await linkRow()).homeChannelId).toBe('chan-1');
  });

  it('makes a new link stale until both lists are posted, and again after a change', async () => {
    const stale = (await listStalePins()).find((p) => p.discordUserId === '4242')!;
    expect(stale).toMatchObject({ homeChannelId: 'chan-1', channel: null, dmMessageId: null, discordUsername: 'kabir' });

    await acknowledgePins('4242', stale.version, stale.day, {
      channel: { channelId: 'chan-1', messageId: 'm1' },
      channelError: null,
      dmMessageId: 'd1',
    });
    expect((await listStalePins()).some((p) => p.discordUserId === '4242')).toBe(false);

    await add('new thing', true);
    expect((await listStalePins()).find((p) => p.discordUserId === '4242')).toMatchObject({
      channel: { channelId: 'chan-1', messageId: 'm1' },
      dmMessageId: 'd1',
    });
  });

  it('is replaced by a relink elsewhere, which keeps every other setting', async () => {
    await setReminder('4242', 'log', 90, 'chan-r', false);
    await db.update(discordLinks).set({ postMarker: 0 }).where(eq(discordLinks.discordUserId, '4242'));

    const { code } = await createLinkCode('4242', 'kabir', 'chan-2');
    await redeemLinkCode(code, env.userId, TZ);
    expect(await linkRow()).toMatchObject({
      homeChannelId: 'chan-2',
      remindLogMinutes: 90,
      remindLogChannelId: 'chan-r',
      remindLogPersistent: 0,
      postMarker: 0,
      // The old channel list stays recorded so the bot can take it down.
      todoPinChannelId: 'chan-1',
      todoPinMessageId: 'm1',
      todoDmPinMessageId: 'd1',
    });
  });

  it('is kept by a relink from a DM', async () => {
    const { code } = await createLinkCode('4242', 'kabir', null);
    await redeemLinkCode(code, env.userId, TZ);
    expect((await linkRow()).homeChannelId).toBe('chan-2');
  });
});
