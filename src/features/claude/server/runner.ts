// Runs Claude through the Claude Agent SDK, which drives a Claude Code
// process, on one person's own plan: their setup-token goes in that process's
// environment, or their sign-in with Claude is read from their folder, and
// nothing else of this server's does. Claude gets no built-in tools (no
// shell, files or web), only the in-process tools a job hands it and the
// read-only tools of the claude.ai connectors they turned on.
//
// Starting the process takes seconds, so each person keeps one started
// process per job, made with the SDK's startup(). A request takes it and a
// new one starts behind it, so the next request finds one ready too.
//
// A job can keep its conversations (`resumable`): the process then writes
// each one to the person's folder, and a later request resumes it by its
// session id. Resuming is a start-up option, so a resumed request starts its
// own process instead of taking the waiting one.
//
// Connectors connect in the background after start-up, so with any on, the
// prompt waits (a few seconds at most) until they have, and the answer
// notes any that didn't.

import crypto from 'node:crypto';
import path from 'node:path';
import { AsyncResource } from 'node:async_hooks';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  query,
  startup,
  type McpServerConfig,
  type Options,
  type Query,
  type SDKUserMessage,
  type WarmQuery,
} from '@anthropic-ai/claude-agent-sdk/core';
import { CONNECTOR_WAIT_MS, runConnectors, waitForConnectors, type SavedConnector } from './connectors';
import { classifyFailure, type ClaudeFailure, type RunSignals } from './failure';
import { claudeEnv, type ClaudeAuth } from './home';

export type ClaudeJob = 'tda' | 'chat';

/** A message's content blocks: text, images, PDFs (Messages API shapes). */
export type PromptBlocks = Exclude<Extract<SDKUserMessage['message'], { role: 'user' }>['content'], string>;
/** Plain text, or text with attachments as content blocks. */
export type ClaudePrompt = string | PromptBlocks;

/**
 * Where tool calls run. The SDK calls in-process tools from its own event
 * handlers, which belong to whichever request started the process, so each
 * query points this at the request that asked, and Next's revalidatePath
 * works inside tools as it does in any route.
 */
export interface ToolContext {
  run<T>(fn: () => Promise<T>): Promise<T>;
}

export interface JobSetup {
  userId: number;
  job: ClaudeJob;
  auth: ClaudeAuth;
  model: string;
  systemPrompt: string;
  maxTurns: number;
  effort?: Options['effort'];
  /** In-process tools, built fresh for each process: an MCP server serves one connection. */
  tools?: { name: string; build: (context: ToolContext) => McpServer };
  /** Anything else the tools were built with, such as the timezone, so a change starts a new process. */
  variant?: string;
  /** Keep each conversation on disk, so a later request can resume it. */
  resumable?: boolean;
  /** The person's claude.ai connectors; the ones that are on load, with a sign-in. */
  connectors?: SavedConnector[];
}

export interface RunResult {
  /** Claude's final answer; null when it failed. */
  text: string | null;
  failure: ClaudeFailure | null;
  timing: { warm: boolean; firstMessageMs: number | null; totalMs: number };
  /** The conversation's id, for resuming it; null when the run never started one. */
  sessionId: string | null;
  /** Connectors that were on but didn't connect, by label: Claude answered without them. */
  unavailable: string[];
}

/** The connectors a run loads: only with a sign-in, which is what can load them. */
function connectorsOf(setup: JobSetup) {
  return runConnectors(setup.auth.kind === 'login' ? (setup.connectors ?? []) : []);
}

function optionsFor(setup: JobSetup, abortController: AbortController, context: ToolContext, resume?: string): Options {
  const connectors = connectorsOf(setup);
  const anyConnector = Object.keys(connectors.servers).length > 0;
  const env = claudeEnv(setup.userId, setup.auth, { connectors: anyConnector });
  return {
    abortController,
    // An empty folder: nothing for Claude Code to pick up as a project.
    cwd: path.join(env.CLAUDE_CONFIG_DIR, 'work'),
    env,
    model: setup.model,
    // Replaces Claude Code's own prompt, which is about coding and long.
    systemPrompt: setup.systemPrompt,
    tools: [],
    mcpServers: {
      ...(setup.tools ? { [setup.tools.name]: { type: 'sdk', name: setup.tools.name, instance: setup.tools.build(context) } } : {}),
      // Each connector that's on, by its claude.ai id and address: Claude
      // Code takes these in mcpServers, though the SDK's type leaves them out.
      ...(connectors.servers as unknown as Record<string, McpServerConfig>),
    },
    allowedTools: [...(setup.tools ? [`mcp__${setup.tools.name}__*`] : []), ...connectors.allowed],
    // A connector's tools that do something, kept out of Claude's sight.
    ...(connectors.disallowed.length ? { disallowedTools: connectors.disallowed } : {}),
    // Anything not allowed above is refused rather than asked about: there is nobody to ask.
    permissionMode: 'dontAsk',
    settingSources: [],
    // Only the servers above: with it, Claude Code loads none of the
    // person's other claude.ai connectors.
    strictMcpConfig: true,
    persistSession: Boolean(setup.resumable),
    ...(resume ? { resume } : {}),
    maxTurns: setup.maxTurns,
    ...(setup.effort ? { effort: setup.effort } : {}),
  };
}

// ---------------------------------------------------------------- warm pool

interface Warm {
  fingerprint: string;
  ready: Promise<WarmQuery>;
  abort: AbortController;
  context: { run: ToolContext['run'] };
}

// On globalThis so a dev-server reload doesn't orphan the processes.
const globalPool = globalThis as unknown as { claudeWarm?: Map<string, Warm> };
const pool = (globalPool.claudeWarm ??= new Map<string, Warm>());

const poolKey = (setup: Pick<JobSetup, 'userId' | 'job'>) => `${setup.userId}:${setup.job}`;

export function fingerprint(setup: JobSetup): string {
  const { auth, model, systemPrompt, maxTurns, effort, variant, resumable } = setup;
  const { servers, allowed, disallowed } = connectorsOf(setup);
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([auth, model, systemPrompt, maxTurns, effort, variant, resumable, servers, allowed, disallowed]))
    .digest('hex');
}

const runDirectly: ToolContext['run'] = (fn) => fn();

function close(warm: Warm) {
  warm.ready.then((q) => q.close()).catch(() => {});
}

/** Starts a process for `setup` unless one with the same settings is waiting. */
export function warmUp(setup: JobSetup): void {
  const key = poolKey(setup);
  const print = fingerprint(setup);
  const existing = pool.get(key);
  if (existing?.fingerprint === print) return;
  if (existing) close(existing);

  const abort = new AbortController();
  const context = { run: runDirectly };
  const ready = startup({ options: optionsFor(setup, abort, context) });
  const warm: Warm = { fingerprint: print, ready, abort, context };
  ready.catch((error) => {
    if (pool.get(key) === warm) pool.delete(key);
    console.error(`[claude] couldn't start a ${setup.job} process for user ${setup.userId}:`, error);
  });
  pool.set(key, warm);
}

/** Closes a person's waiting processes, after their token or models change. */
export function forgetWarm(userId: number): void {
  for (const job of ['tda', 'chat'] as const) {
    const key = poolKey({ userId, job });
    const warm = pool.get(key);
    if (warm) close(warm);
    pool.delete(key);
  }
}

function takeWarm(setup: JobSetup): Warm | null {
  const key = poolKey(setup);
  const warm = pool.get(key);
  if (!warm) return null;
  pool.delete(key);
  if (warm.fingerprint === fingerprint(setup)) return warm;
  close(warm);
  return null;
}

// ---------------------------------------------------------------- running

interface Attempt {
  signals: RunSignals;
  text: string | null;
  firstMessageMs: number | null;
  /** False when the process gave nothing back at all, e.g. it had exited. */
  answered: boolean;
  sessionId: string | null;
  /** Server names of connectors that didn't connect. */
  unavailable: string[];
}

/**
 * What the SDK takes as a prompt. Content blocks go as one user message in a
 * stream, which a waiting process takes the same as a string, and so does a
 * prompt that must wait for `gate` (connectors connecting). Made fresh for
 * each attempt, since a stream can be read only once.
 */
function sdkPrompt(prompt: ClaudePrompt, gate?: Promise<void>): string | AsyncIterable<SDKUserMessage> {
  if (typeof prompt === 'string' && !gate) return prompt;
  return (async function* () {
    await gate;
    yield { type: 'user' as const, message: { role: 'user' as const, content: prompt }, parent_tool_use_id: null };
  })();
}

async function attempt(
  setup: JobSetup,
  prompt: ClaudePrompt,
  deadline: number,
  warm: Warm | null,
  resume?: string,
): Promise<Attempt> {
  const started = Date.now();
  const signals: RunSignals = {};
  let text: string | null = null;
  let firstMessageMs: number | null = null;
  let answered = false;
  let sessionId: string | null = null;
  let unavailable: string[] = [];

  // With connectors on, the prompt is held until they've connected.
  const connectorNames = Object.keys(connectorsOf(setup).servers);
  let release = () => {};
  const gate = connectorNames.length ? new Promise<void>((resolve) => (release = resolve)) : undefined;

  // Tool calls run in this request's context (see ToolContext).
  const inThisRequest = AsyncResource.bind(<T>(fn: () => Promise<T>) => fn());
  const abort = warm?.abort ?? new AbortController();
  let q: Query;
  try {
    if (warm) {
      warm.context.run = inThisRequest;
      q = (await warm.ready).query(sdkPrompt(prompt, gate));
    } else {
      q = query({ prompt: sdkPrompt(prompt, gate), options: optionsFor(setup, abort, { run: inThisRequest }, resume) });
    }
  } catch (error) {
    return { signals: { thrown: error }, text, firstMessageMs, answered, sessionId, unavailable };
  }

  if (gate) {
    try {
      const capMs = Math.min(CONNECTOR_WAIT_MS, Math.max(0, deadline - Date.now()));
      const readiness = await waitForConnectors(q, connectorNames, capMs, setup.tools ? [setup.tools.name] : []);
      unavailable = readiness.unavailable;
      console.log(
        `[claude] ${setup.job} for user ${setup.userId}: connectors ${readiness.ready.length}/${connectorNames.length} ready in ${readiness.waitedMs} ms` +
          (unavailable.length ? `, not connected: ${unavailable.join(', ')}` : ''),
      );
      if (readiness.others.length) console.warn(`[claude] user ${setup.userId}'s process also has servers it wasn't given: ${readiness.others.join(', ')}`);
    } finally {
      release();
    }
  }

  const timer = setTimeout(() => {
    signals.timedOut = true;
    abort.abort();
  }, Math.max(0, deadline - Date.now()));

  try {
    for await (const message of q) {
      answered = true;
      firstMessageMs ??= Date.now() - started;
      if ('session_id' in message && message.session_id) sessionId = message.session_id;
      if (message.type === 'assistant' && message.error) {
        const said = message.message.content.map((b) => (b.type === 'text' ? b.text : '')).join(' ').trim();
        signals.assistantError = { error: message.error, text: said };
      } else if (message.type === 'rate_limit_event') {
        signals.rateLimit = { status: message.rate_limit_info.status, resetsAt: message.rate_limit_info.resetsAt };
      } else if (message.type === 'result') {
        const ok = message.subtype === 'success';
        signals.result = {
          isError: message.is_error,
          subtype: message.subtype,
          apiErrorStatus: ok ? message.api_error_status : null,
          text: ok ? message.result : undefined,
          errors: ok ? undefined : message.errors,
        };
        if (ok && !message.is_error) text = message.result;
      }
    }
  } catch (error) {
    // After an error result the SDK throws too; the result already says why.
    if (!signals.result) signals.thrown = error;
  } finally {
    clearTimeout(timer);
    q.close();
  }
  return { signals, text, firstMessageMs, answered, sessionId, unavailable };
}

/**
 * One prompt, one answer. Never throws: a failure comes back classified, so
 * the caller can say which kind it was. `timeZone` is for the reset time in
 * a usage-limit message. `resume`, for a resumable job, continues that
 * conversation, in a process started for it.
 */
export async function runClaude(
  setup: JobSetup,
  prompt: ClaudePrompt,
  { timeoutMs, timeZone, resume }: { timeoutMs: number; timeZone: string; resume?: string },
): Promise<RunResult> {
  const started = Date.now();
  const deadline = started + timeoutMs;
  const warm = resume ? null : takeWarm(setup);

  let result = await attempt(setup, prompt, deadline, warm, resume);
  // A waiting process can have died meanwhile; then start one the slow way.
  if (warm && !result.answered && !result.signals.timedOut) result = await attempt(setup, prompt, deadline, null);

  // Ready for this person's next request.
  warmUp(setup);

  const failure =
    classifyFailure(result.signals, timeZone, setup.auth.kind) ?? (result.text == null ? { kind: 'error' as const, reason: 'Claude gave no answer' } : null);
  const timing = { warm: Boolean(warm) && result.answered, firstMessageMs: result.firstMessageMs, totalMs: Date.now() - started };
  console.log(
    `[claude] ${setup.job} for user ${setup.userId} on ${setup.model}: ${timing.warm ? 'warm' : 'cold'}${resume ? ', resumed' : ''}, ` +
      `first message ${timing.firstMessageMs ?? '-'} ms, done in ${timing.totalMs} ms` +
      (failure ? `, failed (${failure.kind}): ${failure.detail ?? failure.reason}` : ''),
  );
  const labels = connectorsOf(setup).labels;
  return { text: failure ? null : result.text, failure, timing, sessionId: result.sessionId, unavailable: result.unavailable.map((name) => labels[name] ?? name) };
}
