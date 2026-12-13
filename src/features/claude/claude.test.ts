import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk/core';
import { eq } from 'drizzle-orm';

// Claude in Discord with the Agent SDK stubbed at its import: the stub plays
// back the messages a real run sends (taken from a run against the real
// SDK with a bad token, and the SDK's documented message types), so token
// storage, the warm pool, failure handling, /tda's checks and /claude's tool
// calls all run for real against an in-memory database.

const scratch = vi.hoisted(() => {
  process.env.DATABASE_PATH = ':memory:';
  process.env.ENCRYPTION_KEY = 'c'.repeat(64);
  // Where the runner makes each person's Claude config folder.
  const dir = `${(process.env.TMPDIR ?? '/tmp').replace(/\/$/, '')}/trackurtime-claude-test-${process.pid}`;
  process.env.TMPDIR = dir;
  return dir;
});

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

type Script = (prompt: string, options: Options) => AsyncGenerator<SDKMessage, void>;
const sdk = vi.hoisted(() => ({
  script: null as unknown as Script,
  runs: [] as { prompt: string; options: Options; warm: boolean }[],
  started: [] as Options[],
}));

vi.mock('@anthropic-ai/claude-agent-sdk/core', async (importOriginal) => {
  const real = await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk/core')>();
  const run = (prompt: string, options: Options, warm: boolean) => {
    sdk.runs.push({ prompt, options, warm });
    return Object.assign(sdk.script(prompt, options), { close: () => {} });
  };
  return {
    ...real,
    query: ({ prompt, options }: { prompt: string; options: Options }) => run(prompt, options, false),
    startup: async ({ options }: { options: Options }) => {
      sdk.started.push(options);
      return { query: (prompt: string) => run(prompt, options, true), close: () => {} };
    },
  };
});

const { db } = await import('@/db');
const { applyMigrations } = await import('@/db/migrate');
const { claudeSettings, discordLinks, taskBoards, tags, tasks, users } = await import('@/db/schema');
const settings = await import('./server/settings');
const { classifyFailure } = await import('./server/failure');
const { checkReading, readTaskLine } = await import('./server/read-task');
const { askClaude } = await import('./server/chat');
const { forgetWarm } = await import('./server/runner');
const { warmClaude } = await import('./server/warm');
const { addTodo, notADate } = await import('@/lib/discord-todos');

const TZ = 'America/New_York';
const TOKEN = 'sk-ant-oat01-' + 'x'.repeat(80);
let userId: number;

// ---- realistic SDK messages

const base = { uuid: '00000000-0000-0000-0000-000000000000', session_id: 's' } as const;

function assistant(text: string, error?: string): SDKMessage {
  return {
    ...base,
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: 'm', type: 'message', role: 'assistant', model: error ? '<synthetic>' : 'claude-haiku-5-5', content: [{ type: 'text', text }] },
    ...(error ? { error } : {}),
  } as unknown as SDKMessage;
}

function result(text: string, isError = false, apiErrorStatus: number | null = null): SDKMessage {
  return {
    ...base,
    type: 'result',
    subtype: 'success',
    is_error: isError,
    api_error_status: apiErrorStatus,
    result: text,
    duration_ms: 1,
    duration_api_ms: 1,
    num_turns: 1,
    stop_reason: 'end_turn',
    total_cost_usd: 0,
    usage: {},
    modelUsage: {},
    permission_denials: [],
  } as unknown as SDKMessage;
}

const init = { ...base, type: 'system', subtype: 'init', tools: [], mcp_servers: [], model: 'claude-haiku-5-5' } as unknown as SDKMessage;

/** Claude answers `text`. */
const answers = (text: string): Script =>
  async function* () {
    yield init;
    yield assistant(text);
    yield result(text);
  };

/** The plan's five-hour limit: what Claude Code sends, then the SDK's throw. */
const usageLimit = (resetsAt: number): Script =>
  async function* () {
    yield init;
    yield {
      ...base,
      type: 'rate_limit_event',
      rate_limit_info: { status: 'rejected', resetsAt, rateLimitType: 'five_hour' },
    } as unknown as SDKMessage;
    const said = "You've hit your session limit · resets 3pm";
    yield assistant(said, 'rate_limit');
    yield result(said, true, 429);
    throw new Error(`Claude Code returned an error result: ${said}`);
  };

/** A token Claude no longer accepts: as captured from a real run. */
const badToken: Script = async function* () {
  yield init;
  const said = 'Failed to authenticate. API Error: 401 OAuth access token is invalid.';
  yield assistant(said, 'authentication_failed');
  yield result(said, true, 401);
  throw new Error(`Claude Code returned an error result: ${said}`);
};

const reading = (fields: Record<string, unknown>) =>
  JSON.stringify({ board: null, tags: [], priority: 0, due_date: null, due_time: null, asap: false, repeat: null, date_text: null, ...fields });

beforeAll(async () => {
  applyMigrations();
  userId = db.insert(users).values({ username: 'alice', passwordHash: 'x' }).returning().get().id;
  await db.insert(taskBoards).values([
    { userId, name: 'Inbox', isDefault: 1, orderIndex: 0 },
    { userId, name: 'School', isDefault: 0, orderIndex: 1 },
  ]);
  await db.insert(tags).values({ userId, name: 'reading', color: '#fff', scope: 'task', orderIndex: 0 });
  await db.insert(discordLinks).values({ discordUserId: 'd1', discordUsername: 'alice', userId, timeZone: TZ });
});

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Wednesday 2026-03-04, 10:00 in New York.
  vi.setSystemTime(new Date('2026-03-04T15:00:00Z'));
  forgetWarm(userId);
  sdk.runs.length = 0;
  sdk.started.length = 0;
  await db.delete(claudeSettings);
});

describe('token storage', () => {
  it('seals the token, never shows it, and needs it switched on', async () => {
    expect(await settings.getClaudeSettings(userId)).toEqual({
      tokenSet: false,
      enabled: true,
      tdaModel: 'claude-haiku-5-5',
      chatModel: 'claude-opus-5-5',
    });
    await settings.saveClaudeToken(userId, TOKEN);
    const [row] = await db.select().from(claudeSettings);
    expect(row.token).not.toContain(TOKEN.slice(14));
    expect((await settings.getClaudeSettings(userId)).tokenSet).toBe(true);
    expect((await settings.getClaudeAccess(userId))?.token).toBe(TOKEN);

    await settings.updateClaudeSettings(userId, { enabled: false });
    expect(await settings.getClaudeAccess(userId)).toBeNull();
    await settings.updateClaudeSettings(userId, { enabled: true, chatModel: 'claude-sonnet-5-5' });
    expect(await settings.getClaudeAccess(userId)).toMatchObject({ chatModel: 'claude-sonnet-5-5' });

    await settings.removeClaudeToken(userId);
    expect(await settings.getClaudeAccess(userId)).toBeNull();
    expect((await settings.getClaudeSettings(userId)).tokenSet).toBe(false);
  });

  it('turns away an API key and junk', () => {
    expect(settings.checkSetupToken(TOKEN)).toBeNull();
    expect(settings.checkSetupToken('sk-ant-api03-' + 'x'.repeat(80))).toMatch(/API key/);
    expect(settings.checkSetupToken('')).not.toBeNull();
    expect(settings.checkSetupToken('abc')).not.toBeNull();
  });
});

describe('classifyFailure', () => {
  it('tells the usage limit apart, with when it resets', () => {
    const resetsAt = Date.parse('2026-03-04T20:00:00Z') / 1000;
    expect(classifyFailure({ rateLimit: { status: 'rejected', resetsAt } }, TZ)).toMatchObject({
      kind: 'usage_limit',
      reason: "your Claude plan's usage limit is reached, resets 3:00pm",
    });
    // Without the event, the text alone is enough.
    expect(
      classifyFailure({ result: { isError: true, subtype: 'success', text: "You've hit your weekly limit · resets Mon" } }, TZ)?.kind,
    ).toBe('usage_limit');
  });

  it('names a bad token, a busy API, a timeout and anything else', () => {
    expect(classifyFailure({ assistantError: { error: 'authentication_failed', text: '' } }, TZ)?.kind).toBe('auth');
    expect(classifyFailure({ result: { isError: true, subtype: 'success', apiErrorStatus: 403 } }, TZ)?.kind).toBe('auth');
    expect(classifyFailure({ assistantError: { error: 'overloaded', text: '' }, result: { isError: true, subtype: 'success' } }, TZ)?.reason).toMatch(
      /busy/,
    );
    expect(classifyFailure({ timedOut: true }, TZ)?.kind).toBe('timeout');
    expect(classifyFailure({ thrown: new Error('spawn ENOENT') }, TZ)).toMatchObject({ kind: 'error', reason: 'Claude ran into an error (unknown)' });
    expect(classifyFailure({ result: { isError: false, subtype: 'error_max_turns' } }, TZ)?.reason).toMatch(/error_max_turns/);
  });

  it('lets a clean result win over a retried error on the way', () => {
    expect(
      classifyFailure(
        { assistantError: { error: 'overloaded', text: '' }, result: { isError: false, subtype: 'success', text: 'ok' } },
        TZ,
      ),
    ).toBeNull();
  });
});

describe('checkReading', () => {
  const ctx = { text: 'essay fri 5pm on my school list, urgent', boards: [{ name: 'Inbox' }, { name: 'School' }], tags: [{ name: 'reading' }] };

  it('takes a good reading, in the fixed rules\' shape', () => {
    const out = checkReading(
      '```json\n' + reading({ title: 'essay', board: 'school', priority: 3, due_date: '2026-03-06', due_time: '17:00', date_text: 'fri 5pm' }) + '\n```',
      ctx,
    );
    expect(out).toEqual({
      ok: true,
      parsed: {
        title: 'essay',
        board: 'School',
        tags: [],
        priority: 3,
        due: { date: '2026-03-06', time: '17:00' },
        asap: false,
        rrule: null,
        repeatLabel: null,
        dateText: 'fri 5pm',
      },
    });
  });

  it('normalises a repeat and describes it', () => {
    const out = checkReading(
      reading({ title: 'gym', repeat: 'RRULE:FREQ=WEEKLY;BYDAY=MO', due_date: '2026-03-09', due_time: '7:00', date_text: 'every mon 7am' }),
      { ...ctx, text: 'gym every mon 7am' },
    );
    expect(out.ok && out.parsed).toMatchObject({ rrule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO', repeatLabel: 'every mon', due: { time: '07:00' } });
  });

  it.each([
    ['not json', 'Sure! The task is essay.', /other than JSON/],
    ['a missing field', JSON.stringify({ title: 'essay' }), /missing fields/],
    ['an empty title', reading({ title: '  ' }), /no title/],
    ['a made-up board', reading({ title: 'essay', board: 'Work' }), /board you don't have \(Work\)/],
    ['a made-up tag', reading({ title: 'essay', tags: ['homework'] }), /tag you don't have \(homework\)/],
    ['a date that does not exist', reading({ title: 'essay', due_date: '2026-02-30', date_text: 'fri' }), /isn't a date/],
    ['a time without a day', reading({ title: 'essay', due_time: '17:00' }), /time without a day/],
    ['asap and a date', reading({ title: 'essay', asap: true, due_date: '2026-03-06', date_text: 'fri' }), /both ASAP/],
    ['a repeat it cannot save', reading({ title: 'essay', repeat: 'FREQ=HOURLY', due_date: '2026-03-06', date_text: 'fri' }), /isn't a repeat/],
    ['a repeat without a date', reading({ title: 'essay', repeat: 'FREQ=DAILY;INTERVAL=1', date_text: 'fri' }), /without a first date/],
    ['date words not in the line', reading({ title: 'essay', due_date: '2026-03-06', date_text: 'friday' }), /which words were the date/],
  ])('turns down %s', (_, answer, why) => {
    const out = checkReading(answer, ctx);
    expect(out.ok).toBe(false);
    expect(!out.ok && out.why).toMatch(why);
  });
});

describe('/tda with Claude', () => {
  it('uses the fixed rules, without a word, when Claude is off', async () => {
    const out = await readTaskLine(userId, TZ, 'essay fri');
    expect(out).toMatchObject({ readBy: 'rules', fallback: null, parsed: { title: 'essay' } });
    expect(sdk.runs).toHaveLength(0);
  });

  it("adds Claude's reading, with a locked-down run on the person's token", async () => {
    await settings.saveClaudeToken(userId, TOKEN);
    sdk.script = answers(reading({ title: 'essay', board: 'School', tags: ['reading'], priority: 3, due_date: '2026-03-06', due_time: '17:00', date_text: 'friday at 5' }));
    const text = 'essay friday at 5 for school, tag reading, urgent';
    const out = await readTaskLine(userId, TZ, text);
    expect(out.readBy).toBe('claude');

    const [run] = sdk.runs;
    expect(run.prompt).toContain('Now: wed 2026-03-04 10:00, timezone America/New_York.');
    expect(run.prompt).toContain('Their boards: Inbox, School.');
    expect(run.options).toMatchObject({ model: 'claude-haiku-5-5', tools: [], settingSources: [], permissionMode: 'dontAsk', maxTurns: 1 });
    // The token is the only credential the process sees.
    expect(run.options.env?.CLAUDE_CODE_OAUTH_TOKEN).toBe(TOKEN);
    expect(Object.keys(run.options.env ?? {}).filter((k) => /ANTHROPIC|API_KEY/.test(k))).toEqual([]);
    // A process for the next one started behind it.
    expect(sdk.started).toHaveLength(1);

    const added = await addTodo(userId, TZ, text, out.parsed);
    expect(added.ok && added.added).toMatchObject({ title: 'essay', board: 'School', tags: ['reading'], dateText: 'friday at 5' });

    // "Not a date" still works on a title Claude read, which the fixed rules
    // would have read differently.
    const undone = await notADate(userId, TZ, added.ok ? added.added.id : 0);
    expect(undone).toMatchObject({ ok: true, title: 'essay friday at 5 for school, tag reading, urgent' });
  });

  it('runs the next one on the process that was started for it', async () => {
    await settings.saveClaudeToken(userId, TOKEN);
    sdk.script = answers(reading({ title: 'essay' }));
    await readTaskLine(userId, TZ, 'essay');
    await readTaskLine(userId, TZ, 'essay');
    expect(sdk.runs.map((r) => r.warm)).toEqual([false, true]);
  });

  it('falls back on the usage limit and says so', async () => {
    await settings.saveClaudeToken(userId, TOKEN);
    sdk.script = usageLimit(Date.parse('2026-03-04T20:00:00Z') / 1000);
    const out = await readTaskLine(userId, TZ, 'essay fri !h');
    expect(out).toMatchObject({
      readBy: 'rules',
      parsed: { title: 'essay', priority: 3, due: { date: '2026-03-06' } },
      fallback: { kind: 'usage_limit', reason: "your Claude plan's usage limit is reached, resets 3:00pm" },
    });
  });

  it('falls back on a bad token and on a reading that does not check out', async () => {
    await settings.saveClaudeToken(userId, TOKEN);
    sdk.script = badToken;
    expect((await readTaskLine(userId, TZ, 'essay fri')).fallback?.kind).toBe('auth');

    sdk.script = answers(reading({ title: 'essay', board: 'Work' }));
    const out = await readTaskLine(userId, TZ, 'essay fri');
    expect(out).toMatchObject({ readBy: 'rules', fallback: { kind: 'invalid' }, parsed: { due: { date: '2026-03-06' } } });
    expect(out.fallback?.reason).toMatch(/board you don't have/);
  });
});

describe('/api/discord/todos with Claude', () => {
  async function post(text: string, isPublic: boolean) {
    process.env.DISCORD_BOT_SECRET = 'bot-secret';
    const { POST } = await import('@/app/api/discord/todos/route');
    const { NextRequest } = await import('next/server');
    const res = await POST(
      new NextRequest('http://app.test/api/discord/todos', {
        method: 'POST',
        headers: { authorization: 'Bearer bot-secret' },
        body: JSON.stringify({ discordUserId: 'd1', text, public: isPublic }),
      }),
    );
    return res.json();
  }
  const isPublicOf = async (id: number) => (await db.select().from(tasks).where(eq(tasks.id, id)))[0].isPublic;

  it('keeps a typed tda public and /tda private, read by Claude or by the fixed rules', async () => {
    await settings.saveClaudeToken(userId, TOKEN);
    sdk.script = answers(reading({ title: 'climb', due_date: '2026-03-06', date_text: 'fri' }));
    const typed = await post('climb fri', true);
    expect(typed).toMatchObject({ title: 'climb', readBy: 'claude', fallback: null, isPublic: true, dateText: 'fri' });
    const slash = await post('climb fri', false);
    expect(slash).toMatchObject({ readBy: 'claude', isPublic: false });

    sdk.script = badToken;
    const typedFallback = await post('swim fri', true);
    expect(typedFallback).toMatchObject({ readBy: 'rules', isPublic: true, fallback: { kind: 'auth' }, dateText: 'fri' });
    const slashFallback = await post('swim fri', false);
    expect(slashFallback).toMatchObject({ readBy: 'rules', isPublic: false, fallback: { kind: 'auth' } });

    expect(await Promise.all([typed, slash, typedFallback, slashFallback].map((t) => isPublicOf(t.id)))).toEqual([1, 0, 1, 0]);
  });
});

describe('/claude', () => {
  const caller = { tokenId: null, userId: 0, username: 'alice', timeZone: TZ };

  it("answers with trackurtime's tools, which change real tasks", async () => {
    await settings.saveClaudeToken(userId, TOKEN);
    const access = (await settings.getClaudeAccess(userId))!;
    sdk.script = async function* (_prompt, options) {
      yield init;
      // Claude calls a tool: through the same in-process MCP server the SDK gets.
      const server = (options.mcpServers!.trackurtime as { instance: McpServer }).instance;
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await server.connect(serverSide);
      const client = new Client({ name: 'claude', version: '1' });
      await client.connect(clientSide);
      await client.callTool({ name: 'add_task', arguments: { text: 'gym every mon 7am' } });
      yield assistant('Added gym (#1), every Monday at 7am.');
      yield result('Added gym (#1), every Monday at 7am.');
    };
    const out = await askClaude(access, { ...caller, userId }, 'add gym every monday 7am');
    expect(out).toMatchObject({ ok: true, answer: 'Added gym (#1), every Monday at 7am.' });

    const [run] = sdk.runs;
    expect(run.options).toMatchObject({ model: 'claude-opus-5-5', tools: [], allowedTools: ['mcp__trackurtime__*'], strictMcpConfig: true });
    expect(run.options.systemPrompt).toMatch(/^You are Claude, answering alice through the trackurtime bot/);
    const [task] = await db.select().from(tasks).where(eq(tasks.title, 'gym'));
    // Private, like every task that doesn't ask to be public.
    expect(task).toMatchObject({ title: 'gym', rrule: 'FREQ=WEEKLY;INTERVAL=1', sourceText: 'gym every mon 7am', isPublic: 0 });
  });

  it('tells Claude a typed cl is answered in public, with the same system prompt as /claude', async () => {
    await settings.saveClaudeToken(userId, TOKEN);
    const access = (await settings.getClaudeAccess(userId))!;
    sdk.script = async function* () {
      yield init;
      yield result('ok');
    };
    await askClaude(access, { ...caller, userId }, 'what is due?');
    await askClaude(access, { ...caller, userId }, 'what is due?', true);
    const [privateRun, publicRun] = sdk.runs;
    expect(privateRun.prompt).not.toContain('public there');
    expect(publicRun.prompt).toContain('Typed in my home channel: your reply is public there.');
    // One system prompt for both, so they share the waiting process.
    expect(publicRun.options.systemPrompt).toBe(privateRun.options.systemPrompt);
    expect(publicRun.options.systemPrompt).toMatch(/never names or describes a private task/);
  });

  it('reports the usage limit as a failure', async () => {
    await settings.saveClaudeToken(userId, TOKEN);
    sdk.script = usageLimit(Date.parse('2026-03-04T20:00:00Z') / 1000);
    const out = await askClaude((await settings.getClaudeAccess(userId))!, { ...caller, userId }, 'hi');
    expect(out).toMatchObject({ ok: false, failure: { kind: 'usage_limit' } });
  });

  it('keeps a process waiting for each job once Claude is on', async () => {
    await settings.saveClaudeToken(userId, TOKEN);
    await warmClaude(userId);
    expect(sdk.started.map((o) => o.model)).toEqual(['claude-haiku-5-5', 'claude-opus-5-5']);
    // Same settings: nothing new starts.
    await warmClaude(userId);
    expect(sdk.started).toHaveLength(2);
  });
});
