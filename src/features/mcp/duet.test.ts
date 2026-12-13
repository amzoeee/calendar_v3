import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

// The Duet bridge as a connected Claude sees it: from_duet tasks, closing by
// title, and message_me_on_discord results it can act on without the person.
// Against a real (in-memory) database built from the migrations.

vi.hoisted(() => {
  process.env.DATABASE_PATH = ':memory:';
});
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const { db } = await import('@/db');
const { applyMigrations } = await import('@/db/migrate');
const { discordLinks, discordMessages, tags, taskBoards, taskCompletions, taskTags, tasks, users } = await import('@/db/schema');
const { buildMcpServer } = await import('./server');
const { MESSAGES_PER_HOUR } = await import('@/lib/discord-messages');

const TZ = 'America/New_York';
let userId: number;

async function mcpClient(options: Parameters<typeof buildMcpServer>[1] = {}, tokenId: number | null = 1) {
  const server = buildMcpServer({ tokenId, userId, username: 'alice', timeZone: TZ }, options);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientSide);
  return {
    instructions: () => client.getInstructions() ?? '',
    call: async (name: string, args: Record<string, unknown> = {}) => {
      const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
      const text = res.content[0].text;
      return res.isError ? { error: text } : JSON.parse(text);
    },
  };
}

const duetTag = () => db.select().from(tags).all().find((t) => t.name.toLowerCase() === 'duet');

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
  await db.delete(discordMessages);
  await db.delete(discordLinks);
  // School comes first in the rail, so landing in Inbox shows the default board was picked on purpose.
  await db.insert(taskBoards).values([
    { userId, name: 'School', isDefault: 0, orderIndex: 0 },
    { userId, name: 'Inbox', isDefault: 1, orderIndex: 1 },
  ]);
  await db.insert(tags).values({ userId, name: 'reading', color: '#fff', scope: 'task', orderIndex: 0 });
});

describe('add_task from_duet', () => {
  it('puts the task on the default board, tagged duet, private, making the tag', async () => {
    const c = await mcpClient();
    const res = await c.call('add_task', { title: 'Draft the grant summary', due: '2026-03-06', from_duet: true });
    expect(res.created).toMatchObject({ title: 'Draft the grant summary', board: 'Inbox', tags: ['duet'], public: false, due: '2026-03-06' });
    expect(duetTag()).toMatchObject({ name: 'duet', scope: 'task', isArchived: 0 });
  });

  it('returns the open task instead of a duplicate, however the title is spaced or cased', async () => {
    const c = await mcpClient();
    const first = await c.call('add_task', { title: 'Draft the grant summary', from_duet: true });
    const again = await c.call('add_task', { title: '  draft the  Grant summary ', from_duet: true });
    expect(again.created).toBeUndefined();
    expect(again.existing.id).toBe(first.created.id);
    expect(again.note).toMatch(/nothing was added/);
    expect(await db.select().from(tasks)).toHaveLength(1);

    // Once it's done, the same title is a new task.
    await c.call('complete_task', { title: 'draft the grant summary' });
    expect((await c.call('add_task', { title: 'Draft the grant summary', from_duet: true })).created).toBeDefined();
  });

  it('keeps other tags, reads shorthand, and refuses a board or public', async () => {
    const c = await mcpClient();
    const res = await c.call('add_task', { text: 'read chapter 3 fri #reading', from_duet: true });
    expect(res.created).toMatchObject({ title: 'read chapter 3', board: 'Inbox', tags: ['reading', 'duet'], due: '2026-03-06' });

    expect((await c.call('add_task', { title: 'x', board: 'School', from_duet: true })).error).toMatch(/default board/);
    expect((await c.call('add_task', { text: 'x ~school', from_duet: true })).error).toMatch(/default board/);
    expect((await c.call('add_task', { title: 'x', public: true, from_duet: true })).error).toMatch(/always private/);
    expect(await db.select().from(tasks)).toHaveLength(1);
  });

  it('reuses a duet tag tasks could not use, opening it up', async () => {
    await db.insert(tags).values({ userId, name: 'Duet', color: '#000', scope: 'event', isArchived: 1, orderIndex: 1 });
    const c = await mcpClient();
    const res = await c.call('add_task', { title: 'email Sam', from_duet: true });
    expect(res.created.tags).toEqual(['Duet']);
    expect(duetTag()).toMatchObject({ name: 'Duet', scope: 'both', isArchived: 0 });
    expect(db.select().from(tags).all()).toHaveLength(2);
  });
});

describe('complete_task by title', () => {
  it('closes by exact title, ignoring case, or by the one title containing it', async () => {
    const c = await mcpClient();
    await c.call('add_task', { title: 'Draft the grant summary' });
    await c.call('add_task', { title: 'Book dentist' });

    expect((await c.call('complete_task', { title: 'draft THE grant summary' })).completed.title).toBe('Draft the grant summary');
    expect((await c.call('complete_task', { title: 'dentist' })).completed.title).toBe('Book dentist');
    expect((await c.call('list_tasks')).tasks).toHaveLength(0);
  });

  it('says a task is already done rather than failing', async () => {
    const c = await mcpClient();
    await c.call('add_task', { title: 'Book dentist' });
    await c.call('complete_task', { title: 'Book dentist' });
    const again = await c.call('complete_task', { title: 'book dentist' });
    expect(again.already_done.title).toBe('Book dentist');
    expect(again.note).toMatch(/already done/);
  });

  it('asks for an id when several match, and explains when none do', async () => {
    const c = await mcpClient();
    const a = await c.call('add_task', { title: 'email Sam about rent' });
    const b = await c.call('add_task', { title: 'email Sam the photos' });
    const res = await c.call('complete_task', { title: 'email sam' });
    expect(res.error).toMatch(/Several open tasks match "email sam"/);
    expect(res.error).toContain(`(id ${a.created.id})`);
    expect(res.error).toContain(`(id ${b.created.id})`);
    expect((await c.call('complete_task', { title: 'water plants' })).error).toMatch(/No open task is titled "water plants"/);
    expect((await c.call('complete_task', { title: 'email', completed: false })).error).toMatch(/pass its id/);
    expect((await c.call('complete_task', {})).error).toMatch(/`number`, `id` or `title`/);
    expect((await c.call('list_tasks')).tasks).toHaveLength(2);
  });
});

describe('message_me_on_discord for an assistant acting alone', () => {
  beforeEach(() => {
    process.env.DISCORD_BOT_SECRET = 'test-secret';
  });

  it('queues a long brief and says how delivery works', async () => {
    db.insert(discordLinks).values({ discordUserId: '42', discordUsername: 'alice#1', userId }).run();
    const c = await mcpClient();
    const brief = 'Morning. '.repeat(150).trim();
    const res = await c.call('message_me_on_discord', { text: brief });
    expect(res).toMatchObject({ queued: true, to: 'alice#1', sent_this_hour: 1, limit_per_hour: MESSAGES_PER_HOUR });
    expect(res.delivery).toMatch(/within seconds/);
    expect(db.select().from(discordMessages).all()[0].text).toBe(brief);

    const tooLong = await c.call('message_me_on_discord', { text: 'x'.repeat(1901) });
    expect(tooLong.error).toMatch(/At most 1900 characters. Shorten it and call again/);
  });

  it('tells it not to retry and what to do when Discord is not linked', async () => {
    const res = await (await mcpClient()).call('message_me_on_discord', { text: 'hi' });
    expect(res.error).toMatch(/^Not sent: alice hasn't linked a Discord account/);
    expect(res.error).toMatch(/Don't retry\. Tell them what you wanted to say where you are talking to them now/);
  });

  it('says when the next one can go once the hour is used up', async () => {
    db.insert(discordLinks).values({ discordUserId: '42', discordUsername: 'alice#1', userId }).run();
    const c = await mcpClient();
    for (let i = 0; i < MESSAGES_PER_HOUR; i++) await c.call('message_me_on_discord', { text: `m${i}` });
    const res = await c.call('message_me_on_discord', { text: 'one more' });
    expect(res.error).toMatch(/^Not sent: alice has already had 5 Discord messages/);
    expect(res.error).toMatch(/The next one can go at 2026-03-04T11:00-05:00\. Don't retry before then/);
  });
});

describe('the instructions', () => {
  it('explain from_duet to connected clients but not to /claude in Discord', async () => {
    expect(await (await mcpClient()).instructions()).toMatch(/Claude Duet[^]*from_duet true[^]*complete_task[^]*message_me_on_discord/);
    expect(await (await mcpClient({ inDiscord: true }, null)).instructions()).not.toMatch(/Duet/);
  });
});
