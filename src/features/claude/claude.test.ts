import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk/core';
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
type Prompt = string | AsyncIterable<SDKUserMessage>;
/** A run as the SDK saw it: `blocks` is the message's content when it came as blocks (images, PDFs). */
type Run = { prompt: string; blocks: Exclude<Extract<SDKUserMessage['message'], { role: 'user' }>['content'], string> | null; options: Options; warm: boolean };
const sdk = vi.hoisted(() => ({
  script: null as unknown as Script,
  runs: [] as Run[],
  started: [] as Options[],
  /** What a process reports for its MCP servers, asked again on each poll. */
  mcpStatus: (() => []) as (options: Options) => import('@anthropic-ai/claude-agent-sdk/core').McpServerStatus[],
}));

vi.mock('@anthropic-ai/claude-agent-sdk/core', async (importOriginal) => {
  const real = await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk/core')>();
  const run = (prompt: Prompt, options: Options, warm: boolean) => {
    const entry: Run = { prompt: typeof prompt === 'string' ? prompt : '', blocks: null, options, warm };
    sdk.runs.push(entry);
    // A message in blocks arrives as a stream of one user message, read as the real SDK would.
    const messages = async function* () {
      if (typeof prompt !== 'string') {
        for await (const m of prompt) {
          // Plain text sent as a message (while connectors connect) stays text.
          const content = m.message.content;
          if (typeof content === 'string') {
            entry.prompt = content;
          } else {
            entry.blocks = content as Run['blocks'];
            entry.prompt = entry.blocks!.map((b) => (b.type === 'text' ? b.text : '')).join('');
          }
        }
      }
      yield* sdk.script(entry.prompt, options);
    };
    return Object.assign(messages(), { close: () => {}, mcpServerStatus: async () => sdk.mcpStatus(options) });
  };
  return {
    ...real,
    query: ({ prompt, options }: { prompt: Prompt; options: Options }) => run(prompt, options, false),
    startup: async ({ options }: { options: Options }) => {
      sdk.started.push(options);
      return { query: (prompt: Prompt) => run(prompt, options, true), close: () => {} };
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
  sdk.mcpStatus = () => [];
  await db.delete(claudeSettings);
});

describe('token storage', () => {
  it('seals the token, never shows it, and needs it switched on', async () => {
    expect(await settings.getClaudeSettings(userId)).toEqual({
      tokenSet: false,
      signedIn: false,
      loginEmail: null,
      connectors: [],
      enabled: true,
      tdaModel: 'claude-haiku-5-5',
      chatModel: 'claude-opus-5-5',
    });
    await settings.saveClaudeToken(userId, TOKEN);
    const [row] = await db.select().from(claudeSettings);
    expect(row.token).not.toContain(TOKEN.slice(14));
    expect((await settings.getClaudeSettings(userId)).tokenSet).toBe(true);
    expect((await settings.getClaudeAccess(userId))?.auth).toEqual({ kind: 'token', token: TOKEN });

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
    const out = await askClaude(access, { ...caller, userId }, { text: 'add gym every monday 7am' });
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
    await askClaude(access, { ...caller, userId }, { text: 'what is due?' });
    await askClaude(access, { ...caller, userId }, { text: 'what is due?', isPublic: true });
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
    const out = await askClaude((await settings.getClaudeAccess(userId))!, { ...caller, userId }, { text: 'hi' });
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

describe('images and PDFs', () => {
  const caller = { tokenId: null, userId: 0, username: 'alice', timeZone: TZ };
  const png = { name: 'timetable.png', mediaType: 'image/png', data: Buffer.from('fake png bytes').toString('base64') };
  const pdf = { name: 'syllabus.pdf', mediaType: 'application/pdf', data: Buffer.from('%PDF-1.4 fake').toString('base64') };

  it('reach Claude as image and document blocks after the text, on the waiting process too', async () => {
    await settings.saveClaudeToken(userId, TOKEN);
    const access = (await settings.getClaudeAccess(userId))!;
    sdk.script = answers('Added 3 events.');
    await askClaude(access, { ...caller, userId }, { text: 'add these', files: [png] });
    // The second run takes the process started behind the first.
    await askClaude(access, { ...caller, userId }, { text: 'and this', files: [png, pdf] });
    const [cold, warm] = sdk.runs;
    expect([cold.warm, warm.warm]).toEqual([false, true]);
    expect(warm.blocks).toEqual([
      { type: 'text', text: expect.stringMatching(/^Now: wed 2026-03-04 10:00, timezone America\/New_York\.\n\nand this$/) },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.data } },
      { type: 'document', title: 'syllabus.pdf', source: { type: 'base64', media_type: 'application/pdf', data: pdf.data } },
    ]);
    // A plain question still goes as a plain string.
    await askClaude(access, { ...caller, userId }, { text: 'hi' });
    expect(sdk.runs[2].blocks).toBeNull();
  });

  it('are checked at the app: kind, size, count and total', async () => {
    const { readAttachments } = await import('./server/attachments');
    const big = (mb: number) => 'A'.repeat(Math.ceil((mb * 1024 * 1024 * 4) / 3));
    expect(readAttachments(undefined)).toEqual({ ok: true, files: [] });
    expect(readAttachments([png, pdf])).toEqual({ ok: true, files: [png, pdf] });
    expect(readAttachments([png, png, png, png, png])).toMatchObject({ ok: false, error: 'at most 4 files' });
    expect(readAttachments([{ ...png, mediaType: 'image/heic' }])).toMatchObject({ ok: false, error: "timetable.png: Claude can't read image/heic" });
    expect(readAttachments([{ ...png, data: big(5.1) }])).toMatchObject({ ok: false, error: 'timetable.png is too big' });
    expect(readAttachments([{ ...pdf, data: big(9) }]).ok).toBe(true);
    expect(readAttachments([{ ...pdf, data: big(9) }, { ...png, data: big(4.9) }, { ...png, data: big(4.9) }])).toMatchObject({
      ok: false,
      error: 'the files are too big together',
    });
    expect(readAttachments([{ ...png, data: 'not base64!' }]).ok).toBe(false);
  });
});

describe('follow-ups through /api/discord/claude', () => {
  let otherId: number;
  let sessions = 0;
  // Each new conversation gets its own session id; a resumed one keeps its own. Like Claude
  // Code, the run writes the conversation to the person's folder.
  const transcript = (options: Options, sessionId: string) => `${options.env!.CLAUDE_CONFIG_DIR}/projects/-work/${sessionId}.jsonl`;
  const remembers: Script = async function* (_prompt, options) {
    const session_id = options.resume ?? `00000000-0000-4000-8000-${String(++sessions).padStart(12, '0')}`;
    fs.mkdirSync(`${options.env!.CLAUDE_CONFIG_DIR}/projects/-work`, { recursive: true });
    fs.appendFileSync(transcript(options, session_id), '{}\n');
    yield { ...init, session_id } as SDKMessage;
    yield { ...assistant('ok'), session_id } as SDKMessage;
    yield { ...result('ok'), session_id } as SDKMessage;
  };

  async function post(route: 'claude' | 'claude/messages', body: Record<string, unknown>, discordUserId = 'd1') {
    process.env.DISCORD_BOT_SECRET = 'bot-secret';
    const { POST } = route === 'claude' ? await import('@/app/api/discord/claude/route') : await import('@/app/api/discord/claude/messages/route');
    const { NextRequest } = await import('next/server');
    const res = await POST(
      new NextRequest(`http://app.test/api/discord/${route}`, {
        method: 'POST',
        headers: { authorization: 'Bearer bot-secret' },
        body: JSON.stringify({ discordUserId, ...body }),
      }),
    );
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  }

  /** A typed `cl` answered in messages `messageIds`. */
  async function cl(text: string, isPublic: boolean, messageIds: string[], extra: Record<string, unknown> = {}) {
    const out = await post('claude', { text, public: isPublic, ...extra });
    expect(out.status).toBe(200);
    expect((await post('claude/messages', { conversationId: out.body.conversationId, messageIds })).status).toBe(200);
    return out.body;
  }
  const lastResume = () => sdk.runs.at(-1)!.options.resume;

  beforeAll(async () => {
    otherId = db.insert(users).values({ username: 'bob', passwordHash: 'x' }).returning().get().id;
    await db.insert(discordLinks).values({ discordUserId: 'd2', discordUsername: 'bob', userId: otherId, timeZone: TZ });
  });

  beforeEach(async () => {
    const { claudeConversations, claudeConversationMessages } = await import('@/db/schema');
    await db.delete(claudeConversationMessages);
    await db.delete(claudeConversations);
    await settings.saveClaudeToken(userId, TOKEN);
    await settings.saveClaudeToken(otherId, TOKEN);
    sdk.script = remembers;
  });

  it('continues the conversation on a reply to any part of the answer, in a process that resumes it', async () => {
    const first = await cl('add my classes', true, ['100', '101']);
    expect(first).toMatchObject({ answer: 'ok', fresh: null });
    expect(sdk.runs[0].options.persistSession).toBe(true);
    const session = `00000000-0000-4000-8000-${String(sessions).padStart(12, '0')}`;

    const reply = await post('claude', { text: 'yes', public: true, replyTo: '101', plainReply: true });
    expect(reply.body).toMatchObject({ conversationId: first.conversationId, fresh: null });
    expect(sdk.runs.at(-1)).toMatchObject({ warm: false, options: { resume: session, persistSession: true } });

    // A reply to the follow-up's answer continues the same conversation.
    await post('claude/messages', { conversationId: first.conversationId, messageIds: ['102'] });
    vi.setSystemTime(Date.now() + 25 * 60_000);
    const again = await post('claude', { text: 'cl and friday too', public: true, replyTo: '102' });
    expect(again.body).toMatchObject({ conversationId: first.conversationId, fresh: null });
    expect(lastResume()).toBe(session);
  });

  it('starts fresh for a new cl, and the next new one still gets the waiting process', async () => {
    await cl('what is due?', true, ['200']);
    const fresh = await post('claude', { text: 'what about tomorrow?', public: true });
    expect(fresh.body.fresh).toBeNull();
    expect(lastResume()).toBeUndefined();
    expect(sdk.runs.at(-1)!.warm).toBe(true);
  });

  it('starts fresh, with a note, on a reply more than 30 minutes later', async () => {
    const first = await cl('what is due?', true, ['300']);
    vi.setSystemTime(Date.now() + 31 * 60_000);
    const late = await post('claude', { text: 'and next week?', public: true, replyTo: '300', plainReply: true });
    expect(late.body).toMatchObject({ fresh: 'expired' });
    expect(late.body.conversationId).not.toBe(first.conversationId);
    expect(lastResume()).toBeUndefined();
  });

  it('starts fresh, with a note, when the kept conversation is gone (the server was rebuilt)', async () => {
    await cl('what is due?', true, ['350']);
    fs.rmSync(transcript(sdk.runs[0].options, `00000000-0000-4000-8000-${String(sessions).padStart(12, '0')}`));
    const reply = await post('claude', { text: 'and tomorrow?', public: true, replyTo: '350', plainReply: true });
    expect(reply.body).toMatchObject({ fresh: 'gone' });
    expect(lastResume()).toBeUndefined();
  });

  it("ignores someone else's reply, and starts their own conversation for a cl", async () => {
    await cl('what is due?', true, ['400']);
    const runs = sdk.runs.length;
    const plain = await post('claude', { text: 'me too', public: true, replyTo: '400', plainReply: true }, 'd2');
    expect(plain.status).toBe(204);
    expect(sdk.runs).toHaveLength(runs);

    const typed = await post('claude', { text: 'what is due for me?', public: true, replyTo: '400' }, 'd2');
    expect(typed.body).toMatchObject({ fresh: null });
    expect(lastResume()).toBeUndefined();
    // A reply to a bot message that isn't an answer is ignored too.
    expect((await post('claude', { text: 'thanks', public: true, replyTo: '999', plainReply: true })).status).toBe(204);
  });

  it('never continues a private conversation in public', async () => {
    // A DM conversation, replied to in public (no real reply can do this, but the app holds the line).
    await cl('what are my private tasks?', false, ['500']);
    const leaked = await post('claude', { text: 'and the rest?', public: true, replyTo: '500', plainReply: true });
    expect(leaked.body).toMatchObject({ fresh: 'private' });
    expect(lastResume()).toBeUndefined();

    // /claude's Reply button: a private conversation continues privately.
    const slash = await post('claude', { text: 'what is due?' });
    const button = await post('claude', { text: 'and tomorrow?', conversationId: slash.body.conversationId });
    expect(button.body).toMatchObject({ conversationId: slash.body.conversationId, fresh: null });
    expect(lastResume()).toBeDefined();

    // A public conversation with one private turn is private from then on.
    const pub = await cl('what is due?', true, ['501']);
    await post('claude', { text: 'more', public: false, conversationId: pub.conversationId });
    const after = await post('claude', { text: 'again', public: true, replyTo: '501', plainReply: true });
    expect(after.body).toMatchObject({ fresh: 'private' });
  });

  it("won't note answer messages on someone else's conversation", async () => {
    const mine = await cl('hi', true, ['600']);
    expect((await post('claude/messages', { conversationId: mine.conversationId, messageIds: ['601'] }, 'd2')).status).toBe(404);
  });
});

describe('clearing old conversations', () => {
  it('deletes kept conversations and their images once nobody can continue them', async () => {
    const { sweepSessionFiles } = await import('./server/conversations');
    const root = fs.mkdtempSync(`${scratch}/sweep-`);
    const old = (Date.now() - 60 * 60_000) / 1000;
    const recent = Date.now() / 1000;
    const make = (file: string, mtime: number, dir = false) => {
      const full = `${root}/${file}`;
      fs.mkdirSync(dir ? full : full.slice(0, full.lastIndexOf('/')), { recursive: true });
      if (!dir) fs.writeFileSync(full, 'x');
      fs.utimesSync(full, mtime, mtime);
    };
    const a = 'aaaaaaaa-0000-4000-8000-000000000001';
    const b = 'bbbbbbbb-0000-4000-8000-000000000002';
    make(`user-1/projects/-work/${a}.jsonl`, old);
    make(`user-1/tmp/claude-501/-work/${a}`, old, true);
    make(`user-1/projects/-work/${b}.jsonl`, recent);
    // b's image folder is older than its last turn, but b is still live.
    make(`user-1/tmp/claude-501/-work/${b}`, old, true);
    make('user-1/tmp/claude-501/fswatch-probe/probe', old);

    expect(sweepSessionFiles(Date.now(), root)).toBe(2);
    expect(fs.existsSync(`${root}/user-1/projects/-work/${a}.jsonl`)).toBe(false);
    expect(fs.existsSync(`${root}/user-1/tmp/claude-501/-work/${a}`)).toBe(false);
    expect(fs.existsSync(`${root}/user-1/projects/-work/${b}.jsonl`)).toBe(true);
    expect(fs.existsSync(`${root}/user-1/tmp/claude-501/-work/${b}`)).toBe(true);
    // Claude Code's own files are left alone.
    expect(fs.existsSync(`${root}/user-1/tmp/claude-501/fswatch-probe/probe`)).toBe(true);
  });
});

describe('signed in with Claude, with connectors', () => {
  const caller = { tokenId: null, userId: 0, username: 'alice', timeZone: TZ };
  const connector = (id: string, name: string, on: boolean) => ({
    id,
    name,
    url: `https://mcp-proxy.anthropic.com/v1/mcp/${id}`,
    on,
    readTools: ['slack_search_public_and_private', 'slack_read_thread'],
    otherTools: ['slack_send_message'],
  });
  const SLACK = connector('mcpsrv_slack', 'claude.ai Slack 1e3144ab', true);
  const GMAIL = connector('mcpsrv_gmail', 'claude.ai Gmail', false);

  async function signIn(connectors = [SLACK, GMAIL]) {
    await settings.saveSignIn(userId, 'alice@example.com');
    await settings.saveConnectors(userId, connectors);
  }

  it('saves the sign-in and the connectors, and the sign-in wins over a token until signing out', async () => {
    await settings.saveClaudeToken(userId, TOKEN);
    await signIn();
    expect(await settings.getClaudeSettings(userId)).toMatchObject({
      tokenSet: true,
      signedIn: true,
      loginEmail: 'alice@example.com',
      connectors: [
        { id: 'mcpsrv_slack', label: 'Slack 1e3144ab', on: true, readTools: 2, otherTools: 1 },
        { id: 'mcpsrv_gmail', label: 'Gmail', on: false, readTools: 2, otherTools: 1 },
      ],
    });
    expect(await settings.getClaudeAccess(userId)).toMatchObject({ auth: { kind: 'login' }, connectors: [SLACK, GMAIL] });

    expect(await settings.setConnectorOn(userId, 'mcpsrv_gmail', true)).toBe(true);
    expect(await settings.setConnectorOn(userId, 'nope', true)).toBe(false);
    expect((await settings.getSavedConnectors(userId)).map((c) => c.on)).toEqual([true, true]);

    await settings.clearSignIn(userId);
    expect(await settings.getClaudeAccess(userId)).toMatchObject({ auth: { kind: 'token', token: TOKEN }, connectors: [] });
    expect(await settings.getClaudeSettings(userId)).toMatchObject({ signedIn: false, loginEmail: null, connectors: [] });
  });

  it('runs on the sign-in, with only the connectors that are on, and only their read-only tools', async () => {
    await signIn();
    sdk.mcpStatus = () => [{ name: 'Slack_1e3144ab', status: 'connected' }, { name: 'trackurtime', status: 'connected' }];
    sdk.script = answers('Found it.');
    const out = await askClaude((await settings.getClaudeAccess(userId))!, { ...caller, userId }, { text: 'what did sam say about the demo?' });
    expect(out).toMatchObject({ ok: true, answer: 'Found it.' });

    const { options } = sdk.runs[0];
    // No token: Claude Code reads the sign-in from the person's folder.
    expect(options.env?.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(options.env?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe('true');
    expect(options.strictMcpConfig).toBe(true);
    expect(Object.keys(options.mcpServers!)).toEqual(['trackurtime', 'Slack_1e3144ab']);
    expect(options.mcpServers!.Slack_1e3144ab).toEqual({ type: 'claudeai-proxy', url: SLACK.url, id: 'mcpsrv_slack' });
    expect(options.allowedTools).toEqual([
      'mcp__trackurtime__*',
      'mcp__Slack_1e3144ab__slack_search_public_and_private',
      'mcp__Slack_1e3144ab__slack_read_thread',
    ]);
    expect(options.disallowedTools).toEqual(['mcp__Slack_1e3144ab__slack_send_message']);
    expect(options.permissionMode).toBe('dontAsk');
  });

  it('holds the prompt until the connectors have connected, on a waiting process too', async () => {
    await signIn();
    // Nothing at first, then connecting, then connected: one step per poll.
    let polls = 0;
    sdk.mcpStatus = () => {
      polls++;
      if (polls === 1) return [];
      if (polls === 2) return [{ name: 'Slack_1e3144ab', status: 'pending' }];
      return [{ name: 'Slack_1e3144ab', status: 'connected' }];
    };
    let pollsWhenAsked = 0;
    sdk.script = async function* () {
      pollsWhenAsked = polls;
      yield init;
      yield result('ok');
    };
    const access = (await settings.getClaudeAccess(userId))!;
    await askClaude(access, { ...caller, userId }, { text: 'hi' });
    expect(pollsWhenAsked).toBe(3);

    // The next one takes the process started behind it, and waits the same way.
    polls = 0;
    await askClaude(access, { ...caller, userId }, { text: 'hi again' });
    expect(sdk.runs.map((r) => r.warm)).toEqual([false, true]);
    expect(pollsWhenAsked).toBe(3);
    // The prompt goes as one user message once released.
    expect(sdk.runs[1].prompt).toMatch(/hi again$/);
  });

  it('answers without a connector that failed, and says so in one line', async () => {
    await signIn([SLACK, { ...GMAIL, on: true }]);
    sdk.mcpStatus = () => [
      { name: 'Slack_1e3144ab', status: 'connected' },
      { name: 'Gmail', status: 'needs-auth' },
    ];
    sdk.script = answers('Updated task 6 with the standup details.');
    const out = await askClaude((await settings.getClaudeAccess(userId))!, { ...caller, userId }, { text: 'add the standup details to 6', isPublic: true });
    expect(out.ok && out.answer).toBe(
      "Updated task 6 with the standup details.\n-# Gmail didn't connect, so Claude answered without it. If it keeps happening, reconnect it on claude.ai.",
    );
  });

  it('tells Claude, in the system prompt and in a public message, to keep connector contents out of public replies', async () => {
    await signIn();
    sdk.mcpStatus = () => [{ name: 'Slack_1e3144ab', status: 'connected' }];
    sdk.script = answers('ok');
    await askClaude((await settings.getClaudeAccess(userId))!, { ...caller, userId }, { text: 'what is new?', isPublic: true });
    const [run] = sdk.runs;
    expect(run.options.systemPrompt).toMatch(/never quote, summarize or describe it/);
    expect(run.options.systemPrompt).toMatch(/"updated task 6 with the standup details"/);
    expect(run.prompt).toContain("Don't quote, summarize or describe anything from my connectors");
  });

  it('keeps connectors out with a token, and a token run has nothing to wait for', async () => {
    await settings.saveClaudeToken(userId, TOKEN);
    sdk.script = answers('ok');
    await askClaude((await settings.getClaudeAccess(userId))!, { ...caller, userId }, { text: 'hi' });
    const { options } = sdk.runs[0];
    expect(options.env?.CLAUDE_CODE_OAUTH_TOKEN).toBe(TOKEN);
    expect(options.env?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false');
    expect(Object.keys(options.mcpServers!)).toEqual(['trackurtime']);
    expect(options.disallowedTools).toBeUndefined();
  });

  it('starts a new waiting process when the connectors that are on or the way of signing in change', async () => {
    await signIn();
    await warmClaude(userId);
    expect(sdk.started).toHaveLength(2);
    await warmClaude(userId);
    expect(sdk.started).toHaveLength(2);

    await settings.setConnectorOn(userId, 'mcpsrv_gmail', true);
    await warmClaude(userId);
    // /claude's process restarts; /tda's has no connectors, so it stays.
    expect(sdk.started).toHaveLength(3);
    expect(Object.keys(sdk.started[2].mcpServers!)).toEqual(['trackurtime', 'Slack_1e3144ab', 'Gmail']);

    await settings.saveClaudeToken(userId, TOKEN);
    await settings.clearSignIn(userId);
    await warmClaude(userId);
    // Both restart on the token.
    expect(sdk.started).toHaveLength(5);
    expect(sdk.started.slice(3).map((o) => o.env?.CLAUDE_CODE_OAUTH_TOKEN)).toEqual([TOKEN, TOKEN]);
  });
});
