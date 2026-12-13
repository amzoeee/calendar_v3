import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { eq } from 'drizzle-orm';

// The task tools called through an MCP client, against a real (in-memory)
// database built from the migrations.

vi.hoisted(() => {
  process.env.DATABASE_PATH = ':memory:';
});
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const { db } = await import('@/db');
const { applyMigrations } = await import('@/db/migrate');
const { tags, taskBoards, taskCompletions, taskTags, tasks, users } = await import('@/db/schema');
const { buildMcpServer } = await import('./server');

const TZ = 'America/New_York';
let userId: number;

async function mcpClient(options: Parameters<typeof buildMcpServer>[1] = {}, tokenId: number | null = 1) {
  const server = buildMcpServer({ tokenId, userId, username: 'alice', timeZone: TZ }, options);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientSide);
  return {
    tools: async () => (await client.listTools()).tools.map((t) => t.name),
    call: async (name: string, args: Record<string, unknown> = {}) => {
      const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
      const text = res.content[0].text;
      return res.isError ? { error: text } : JSON.parse(text);
    },
  };
}

beforeAll(() => {
  applyMigrations();
  userId = db.insert(users).values({ username: 'alice', passwordHash: 'x' }).returning().get().id;
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Wednesday 2026-03-04, 10:00 in New York.
  vi.setSystemTime(new Date('2026-03-04T15:00:00Z'));
  await db.delete(taskCompletions);
  await db.delete(taskTags);
  await db.delete(tasks);
  await db.delete(taskBoards);
  await db.delete(tags);
  await db.insert(taskBoards).values([
    { userId, name: 'Inbox', isDefault: 1, orderIndex: 0 },
    { userId, name: 'School', isDefault: 0, orderIndex: 1 },
  ]);
  await db.insert(tags).values({ userId, name: 'reading', color: '#fff', scope: 'task', orderIndex: 0 });
});

describe('task tools', () => {
  it('adds from /tda shorthand and lists in the Discord order', async () => {
    const c = await mcpClient();
    const essay = await c.call('add_task', { text: 'essay fri 5pm !h #reading ~school' });
    expect(essay.created).toMatchObject({
      number: 1,
      title: 'essay',
      board: 'School',
      tags: ['reading'],
      priority: 'high',
      due: '2026-03-06T17:00-05:00',
    });
    await c.call('add_task', { title: 'groceries' });
    await c.call('add_task', { title: 'gym', due: '2026-03-09T07:00', repeat: 'every mon' });

    const { tasks: listed } = await c.call('list_tasks');
    expect(listed.map((t: { title: string }) => t.title)).toEqual(['essay', 'gym', 'groceries']);
    expect(listed[1].repeat).toEqual({ rule: 'FREQ=WEEKLY;INTERVAL=1', words: 'every mon' });

    const school = await c.call('list_tasks', { board: 'school' });
    expect(school.tasks).toHaveLength(1);
  });

  it('takes a repeat phrase alone, with its first date', async () => {
    const c = await mcpClient();
    const res = await c.call('add_task', { title: 'review', repeat: 'every other fri' });
    // The same first date /tda gives the phrase.
    expect(res.created.due).toBe('2026-03-13');
    expect(res.created.repeat).toEqual({ rule: 'FREQ=WEEKLY;INTERVAL=2', words: 'every other fri' });
  });

  it('refuses names that do not exist and mixed inputs', async () => {
    const c = await mcpClient();
    expect((await c.call('add_task', { title: 'x', board: 'Work' })).error).toMatch(/No board named "Work". Boards: Inbox, School/);
    expect((await c.call('add_task', { title: 'x', tags: ['nope'] })).error).toMatch(/No task tag named "nope"/);
    expect((await c.call('add_task', { text: 'x', priority: 'high' })).error).toMatch(/With `text`/);
    expect((await c.call('add_task', { title: 'x', repeat: 'whenever' })).error).toMatch(/Can't read "whenever" as a repeat/);
    expect(await db.select().from(tasks)).toHaveLength(0);
  });

  it('updates fields and returns what was there before', async () => {
    const c = await mcpClient();
    await c.call('add_task', { text: 'essay fri !l' });
    const res = await c.call('update_task', {
      number: 1,
      title: 'history essay',
      board: 'School',
      tags: ['reading'],
      priority: 'high',
      due: '2026-03-10T09:30',
    });
    expect(res.previous).toMatchObject({ title: 'essay', board: 'Inbox', priority: 'low', due: '2026-03-06', tags: [] });
    expect(res.updated).toMatchObject({
      title: 'history essay',
      board: 'School',
      priority: 'high',
      due: '2026-03-10T09:30-04:00',
      tags: ['reading'],
    });

    // Putting the previous values back restores it.
    const back = await c.call('update_task', { number: 1, title: 'essay', board: 'Inbox', tags: [], priority: 'low', due: '2026-03-06' });
    expect(back.updated).toMatchObject(res.previous);

    const cleared = await c.call('update_task', { number: 1, due: null });
    expect(cleared.updated.due).toBeNull();
    const asap = await c.call('update_task', { number: 1, asap: true });
    expect(asap.updated.asap).toBe(true);
  });

  it('changes nothing when one field is bad', async () => {
    const c = await mcpClient();
    await c.call('add_task', { title: 'essay' });
    const res = await c.call('update_task', { number: 1, title: 'renamed', tags: ['nope'] });
    expect(res.error).toMatch(/No task tag/);
    expect((await c.call('list_tasks')).tasks[0].title).toBe('essay');
  });

  it('completes a task, rolls a repeat on, and can untick', async () => {
    const c = await mcpClient();
    await c.call('add_task', { title: 'essay' });
    await c.call('add_task', { title: 'gym', repeat: 'every mon 7am' });

    const done = await c.call('complete_task', { number: 1 });
    expect(done.completed.title).toBe('essay');
    expect(done.undo).toMatch(/completed false/);
    expect((await c.call('list_tasks')).tasks.map((t: { title: string }) => t.title)).toEqual(['gym']);

    const gym = (await c.call('list_tasks')).tasks[0];
    const rolled = await c.call('complete_task', { id: gym.id });
    expect(rolled).toMatchObject({ repeats: true, previous_due: '2026-03-09T07:00-04:00', next_due: '2026-03-16T07:00-04:00' });

    const undone = await c.call('complete_task', { id: done.completed.id, completed: false });
    expect(undone.uncompleted.title).toBe('essay');
    expect((await c.call('list_tasks')).tasks).toHaveLength(2);
  });

  it('adds private unless asked, shows which is which, and switches either way', async () => {
    const c = await mcpClient();
    expect((await c.call('add_task', { text: 'essay fri' })).created.public).toBe(false);
    expect((await c.call('add_task', { title: 'gym', public: true })).created.public).toBe(true);
    expect((await c.call('add_task', { text: 'run tom', public: true })).created.public).toBe(true);
    const listed = (await c.call('list_tasks')).tasks.map((t: { title: string; public: boolean }) => [t.title, t.public]);
    expect(listed).toEqual([['run', true], ['essay', false], ['gym', true]]);

    const res = await c.call('update_task', { number: 1, public: true });
    expect([res.previous.public, res.updated.public]).toEqual([false, true]);
    expect((await c.call('update_task', { number: 1, public: false })).updated.public).toBe(false);
    const rows = await db.select({ title: tasks.title, isPublic: tasks.isPublic }).from(tasks);
    expect(Object.fromEntries(rows.map((r) => [r.title, r.isPublic]))).toEqual({ essay: 0, gym: 1, run: 1 });
  });

  it('keeps notes in the web app\'s notes, shows them cut short in the list, and clears them', async () => {
    const c = await mcpClient();
    const agenda = 'Standup agenda: https://example.com/doc\n- review PR 12\n- plan the demo';
    const added = await c.call('add_task', { title: 'standup', notes: agenda });
    expect(added.created).toMatchObject({ title: 'standup', notes: agenda });
    expect((await db.select({ description: tasks.description }).from(tasks))[0].description).toBe(agenda);
    // With the shorthand too.
    expect((await c.call('add_task', { text: 'essay fri', notes: 'outline first' })).created).toMatchObject({ title: 'essay', notes: 'outline first' });

    const long = 'x'.repeat(2500);
    const updated = await c.call('update_task', { id: added.created.id, notes: long });
    expect(updated.previous.notes).toBe(agenda);
    // One task: up to 2000 characters.
    expect(updated.updated.notes).toHaveLength(2001);
    expect(updated.updated.notes_cut).toBe(true);
    // The list: up to 200.
    const listed = (await c.call('list_tasks')).tasks.find((t: { title: string }) => t.title === 'standup');
    expect(listed.notes).toBe(`${'x'.repeat(200)}…`);
    expect(listed.notes_cut).toBe(true);

    const cleared = await c.call('update_task', { id: added.created.id, notes: null });
    expect(cleared.updated.notes).toBeUndefined();
    expect((await db.select({ description: tasks.description }).from(tasks).where(eq(tasks.title, 'standup')))[0].description).toBeNull();
    await c.call('update_task', { id: added.created.id, notes: 'again' });
    expect((await c.call('update_task', { id: added.created.id, notes: '' })).updated.notes).toBeUndefined();
  });

  it('removes a task and returns it whole', async () => {
    const c = await mcpClient();
    await c.call('add_task', { text: 'essay fri #reading' });
    const res = await c.call('remove_task', { number: 1 });
    expect(res.removed).toMatchObject({ title: 'essay', tags: ['reading'], due: '2026-03-06' });
    expect((await c.call('list_tasks')).tasks).toHaveLength(0);
    expect((await c.call('remove_task', { number: 1 })).error).toMatch(/No open task numbered 1/);
  });
});

describe('the server as Claude in Discord sees it', () => {
  it('has the task tools but no set_timezone or message_me_on_discord', async () => {
    const names = await (await mcpClient({ inDiscord: true }, null)).tools();
    expect(names).toEqual(expect.arrayContaining(['list_tasks', 'add_task', 'update_task', 'complete_task', 'remove_task']));
    expect(names).not.toContain('set_timezone');
    expect(names).not.toContain('message_me_on_discord');
    const forTokens = await (await mcpClient()).tools();
    expect(forTokens).toEqual(expect.arrayContaining(['set_timezone', 'message_me_on_discord', 'list_tasks']));
  });

  it('runs every tool call through runTool', async () => {
    const ran: string[] = [];
    const c = await mcpClient({ inDiscord: true, runTool: (fn) => (ran.push('tool'), fn()) }, null);
    await c.call('add_task', { title: 'essay' });
    await c.call('list_tasks');
    expect(ran).toHaveLength(2);
  });
});
