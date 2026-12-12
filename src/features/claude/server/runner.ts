// Runs Claude through the Claude Agent SDK, which drives a Claude Code
// process, on one person's own plan: their setup-token goes in that process's
// environment and nothing else of this server's does. Claude gets no built-in
// tools (no shell, files or web), only the in-process tools a job hands it.
//
// Starting the process takes seconds, so each person keeps one started
// process per job, made with the SDK's startup(). A request takes it and a
// new one starts behind it, so the next request finds one ready too.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AsyncResource } from 'node:async_hooks';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { query, startup, type Options, type Query, type WarmQuery } from '@anthropic-ai/claude-agent-sdk/core';
import { classifyFailure, type ClaudeFailure, type RunSignals } from './failure';

export type ClaudeJob = 'tda' | 'chat';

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
  token: string;
  model: string;
  systemPrompt: string;
  maxTurns: number;
  effort?: Options['effort'];
  /** In-process tools, built fresh for each process: an MCP server serves one connection. */
  tools?: { name: string; build: (context: ToolContext) => McpServer };
  /** Anything else the tools were built with, such as the timezone, so a change starts a new process. */
  variant?: string;
}

export interface RunResult {
  /** Claude's final answer; null when it failed. */
  text: string | null;
  failure: ClaudeFailure | null;
  timing: { warm: boolean; firstMessageMs: number | null; totalMs: number };
}

// Variables the Claude Code process may need from ours. Everything else,
// any ANTHROPIC_API_KEY included, stays out, so the person's token is the
// only credential it can see.
const PASSED_ENV = ['PATH', 'TMPDIR', 'LANG', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'];

/** A config folder per person, so the two never share Claude Code state. */
function homeFor(userId: number): string {
  const dir = path.join(os.tmpdir(), 'trackurtime-claude', `user-${userId}`);
  fs.mkdirSync(path.join(dir, 'work'), { recursive: true });
  return dir;
}

function optionsFor(setup: JobSetup, abortController: AbortController, context: ToolContext): Options {
  const home = homeFor(setup.userId);
  const passed = Object.fromEntries(PASSED_ENV.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  return {
    abortController,
    // An empty folder: nothing for Claude Code to pick up as a project.
    cwd: path.join(home, 'work'),
    env: {
      ...passed,
      HOME: home,
      CLAUDE_CONFIG_DIR: home,
      CLAUDE_CODE_OAUTH_TOKEN: setup.token,
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
      // A few quick retries for a busy API; a usage limit isn't retried.
      CLAUDE_CODE_MAX_RETRIES: '2',
      CLAUDE_AGENT_SDK_CLIENT_APP: 'trackurtime',
    },
    model: setup.model,
    // Replaces Claude Code's own prompt, which is about coding and long.
    systemPrompt: setup.systemPrompt,
    tools: [],
    mcpServers: setup.tools
      ? { [setup.tools.name]: { type: 'sdk', name: setup.tools.name, instance: setup.tools.build(context) } }
      : {},
    allowedTools: setup.tools ? [`mcp__${setup.tools.name}__*`] : [],
    // Anything not allowed above is refused rather than asked about: there is nobody to ask.
    permissionMode: 'dontAsk',
    settingSources: [],
    strictMcpConfig: true,
    persistSession: false,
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

function fingerprint(setup: JobSetup): string {
  const { token, model, systemPrompt, maxTurns, effort, variant } = setup;
  return crypto.createHash('sha256').update(JSON.stringify([token, model, systemPrompt, maxTurns, effort, variant])).digest('hex');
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
}

async function attempt(setup: JobSetup, prompt: string, deadline: number, warm: Warm | null): Promise<Attempt> {
  const started = Date.now();
  const signals: RunSignals = {};
  let text: string | null = null;
  let firstMessageMs: number | null = null;
  let answered = false;

  // Tool calls run in this request's context (see ToolContext).
  const inThisRequest = AsyncResource.bind(<T>(fn: () => Promise<T>) => fn());
  const abort = warm?.abort ?? new AbortController();
  let q: Query;
  try {
    if (warm) {
      warm.context.run = inThisRequest;
      q = (await warm.ready).query(prompt);
    } else {
      q = query({ prompt, options: optionsFor(setup, abort, { run: inThisRequest }) });
    }
  } catch (error) {
    return { signals: { thrown: error }, text, firstMessageMs, answered };
  }

  const timer = setTimeout(() => {
    signals.timedOut = true;
    abort.abort();
  }, Math.max(0, deadline - Date.now()));

  try {
    for await (const message of q) {
      answered = true;
      firstMessageMs ??= Date.now() - started;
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
  return { signals, text, firstMessageMs, answered };
}

/**
 * One prompt, one answer. Never throws: a failure comes back classified, so
 * the caller can say which kind it was. `timeZone` is for the reset time in
 * a usage-limit message.
 */
export async function runClaude(
  setup: JobSetup,
  prompt: string,
  { timeoutMs, timeZone }: { timeoutMs: number; timeZone: string },
): Promise<RunResult> {
  const started = Date.now();
  const deadline = started + timeoutMs;
  const warm = takeWarm(setup);

  let result = await attempt(setup, prompt, deadline, warm);
  // A waiting process can have died meanwhile; then start one the slow way.
  if (warm && !result.answered && !result.signals.timedOut) result = await attempt(setup, prompt, deadline, null);

  // Ready for this person's next request.
  warmUp(setup);

  const failure = classifyFailure(result.signals, timeZone) ?? (result.text == null ? { kind: 'error' as const, reason: 'Claude gave no answer' } : null);
  const timing = { warm: Boolean(warm) && result.answered, firstMessageMs: result.firstMessageMs, totalMs: Date.now() - started };
  console.log(
    `[claude] ${setup.job} for user ${setup.userId} on ${setup.model}: ${timing.warm ? 'warm' : 'cold'}, ` +
      `first message ${timing.firstMessageMs ?? '-'} ms, done in ${timing.totalMs} ms` +
      (failure ? `, failed (${failure.kind}): ${failure.detail ?? failure.reason}` : ''),
  );
  return { text: failure ? null : result.text, failure, timing };
}
