// Sign in with Claude: a claude.ai login made into the person's own Claude
// folder, which Claude Code then keeps and renews itself (a file on Linux,
// the keychain on macOS). Unlike a setup-token, it can load claude.ai
// connectors.
//
// The sign-in runs in a Claude Code process through the Agent SDK's own
// sign-in calls: claudeAuthenticate gives the claude.ai link that ends on a
// page showing a code, and claudeOAuthCallback takes that code back. The SDK
// has them on every Query but leaves them out of its published types, so
// they're typed here and checked before use. Signing out runs
// `claude auth logout` on the same folder, with the binary the SDK runs.
//
// Codes and tokens are never logged or returned.

import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import { query, type Query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk/core';
import { claudeEnv, homeFor } from './home';

/** The sign-in calls the SDK has on a Query, outside its published types. */
interface SignInCalls {
  claudeAuthenticate(loginWithClaudeAi: boolean): Promise<{ manualUrl: string; automaticUrl: string }>;
  claudeOAuthCallback(authorizationCode: string, state: string): Promise<unknown>;
  claudeOAuthWaitForCompletion(): Promise<unknown>;
}

function signInCalls(q: Query): (Query & SignInCalls) | null {
  const calls = q as Query & Partial<SignInCalls>;
  return typeof calls.claudeAuthenticate === 'function' && typeof calls.claudeOAuthCallback === 'function'
    ? (calls as Query & SignInCalls)
    : null;
}

interface Pending {
  q: Query & SignInCalls;
  /** The state the sign-in link carries; the pasted code must come back with it. */
  state: string;
  /** Settles when Claude Code says the sign-in is done (or over). */
  completion: Promise<unknown>;
  close: () => void;
}

// A sign-in waits for the person to come back with the code, up to this long.
const SIGN_IN_TTL_MS = 15 * 60_000;
const FINISH_TIMEOUT_MS = 60_000;

// On globalThis so a dev-server reload doesn't orphan the processes.
const globalPending = globalThis as unknown as { claudeSignIns?: Map<number, Pending> };
const pending = (globalPending.claudeSignIns ??= new Map<number, Pending>());

export type SignInStart = { ok: true; url: string } | { ok: false; error: string };
/** `over`: the sign-in ended with the error, so a new one has to start. */
export type SignInFinish = { ok: true; email: string | null } | { ok: false; error: string; over: boolean };

/** Ends a sign-in still waiting for its code. */
export function cancelSignIn(userId: number): void {
  pending.get(userId)?.close();
}

/** Starts a sign-in into the person's folder and gives the claude.ai link for it. */
export async function startSignIn(userId: number): Promise<SignInStart> {
  cancelSignIn(userId);

  // A prompt that never comes: the process only serves the sign-in.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  async function* nothing(): AsyncGenerator<SDKUserMessage> {
    await held;
  }
  const abort = new AbortController();
  const home = homeFor(userId);
  const q = query({
    prompt: nothing(),
    options: {
      abortController: abort,
      cwd: path.join(home, 'work'),
      env: claudeEnv(userId, null),
      tools: [],
      mcpServers: {},
      settingSources: [],
      strictMcpConfig: true,
      persistSession: false,
    },
  });
  // Messages aren't needed, but the stream must be read for the process to run.
  void (async () => {
    try {
      for await (const message of q) void message;
    } catch {
      // Closed: nothing to report.
    }
  })();

  let timer: NodeJS.Timeout | undefined;
  const close = () => {
    clearTimeout(timer);
    if (pending.get(userId)?.q === q) pending.delete(userId);
    release();
    q.close();
  };

  const calls = signInCalls(q);
  if (!calls) {
    close();
    console.error('[claude] this Agent SDK has no sign-in calls (claudeAuthenticate)');
    return { ok: false, error: 'Signing in isn’t available with this server’s version of Claude Code.' };
  }
  try {
    const { manualUrl } = await calls.claudeAuthenticate(true);
    const state = new URL(manualUrl).searchParams.get('state') ?? '';
    const completion = calls.claudeOAuthWaitForCompletion();
    completion.catch(() => {});
    timer = setTimeout(close, SIGN_IN_TTL_MS);
    timer.unref?.();
    pending.set(userId, { q: calls, state, completion, close });
    return { ok: true, url: manualUrl };
  } catch (error) {
    close();
    console.error(`[claude] couldn't start a sign-in for user ${userId}:`, errorText(error));
    return { ok: false, error: 'Couldn’t start signing in. Try again in a moment.' };
  }
}

/**
 * Finishes the person's sign-in with what claude.ai showed them: "code#state",
 * or the code alone. On success the sign-in is in their folder.
 */
export async function finishSignIn(userId: number, pasted: string): Promise<SignInFinish> {
  const flow = pending.get(userId);
  if (!flow) return { ok: false, error: 'That sign-in is over. Start again.', over: true };
  const text = pasted.trim().replace(/\s+/g, '');
  if (!text) return { ok: false, error: 'Paste the code claude.ai showed you.', over: false };
  const [code, state = flow.state] = text.split('#');
  if (state !== flow.state) return { ok: false, error: 'That code is from another sign-in. Use the link above, or start again.', over: false };

  try {
    await withTimeout(flow.q.claudeOAuthCallback(code, state), FINISH_TIMEOUT_MS);
    // Done once Claude Code has saved it. A flow that already ended on the
    // callback answers with an error here, which is fine: the check below says.
    await withTimeout(flow.completion, FINISH_TIMEOUT_MS).catch(() => {});
    const account = await withTimeout(flow.q.accountInfo(), 10_000).catch(() => null);
    const status = await signInStatus(userId);
    if (!status.loggedIn) return { ok: false, error: 'Claude didn’t keep the sign-in. Start again.', over: true };
    return { ok: true, email: status.email ?? account?.email ?? null };
  } catch (error) {
    // Claude Code's own words say what was wrong with the code, and hold no secrets.
    const said = errorText(error);
    console.warn(`[claude] sign-in for user ${userId} failed: ${said}`);
    return { ok: false, error: said.startsWith('That code') ? said : 'Signing in didn’t work. Start again and paste the new code.', over: true };
  } finally {
    flow.close();
  }
}

// ---------------------------------------------------------------- claude auth

/**
 * The Claude Code binary the SDK runs: its package for this platform, found
 * the way the SDK finds it (on Linux, the glibc build first unless the
 * system is musl-based).
 */
export function claudeExecutable(): string {
  const require = createRequire(path.join(process.cwd(), 'package.json'));
  const sdkDir = path.dirname(require.resolve('@anthropic-ai/claude-agent-sdk'));
  const fromSdk = createRequire(path.join(sdkDir, 'package.json'));
  const { platform, arch } = process;
  const glibc = Boolean((process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined)?.header?.glibcVersionRuntime);
  const linux = glibc ? [`linux-${arch}`, `linux-${arch}-musl`] : [`linux-${arch}-musl`, `linux-${arch}`];
  const names = platform === 'linux' ? linux : [`${platform}-${arch}`];
  for (const name of names) {
    try {
      return fromSdk.resolve(`@anthropic-ai/claude-agent-sdk-${name}/claude${platform === 'win32' ? '.exe' : ''}`);
    } catch {
      // Not installed for this platform: try the next.
    }
  }
  throw new Error(`No Claude Code binary for ${platform}-${arch}`);
}

const run = promisify(execFile);

async function claudeAuth(userId: number, args: string[]) {
  // Next's types require NODE_ENV in any environment; Claude Code doesn't need it.
  const env = claudeEnv(userId, null) as NodeJS.ProcessEnv;
  return run(claudeExecutable(), ['auth', ...args], { env, cwd: path.join(homeFor(userId), 'work'), timeout: 20_000 });
}

/** Whether the person's folder holds a claude.ai sign-in, and whose: `claude auth status`. */
export async function signInStatus(userId: number): Promise<{ loggedIn: boolean; email: string | null }> {
  let out: string;
  try {
    out = (await claudeAuth(userId, ['status', '--json'])).stdout;
  } catch (error) {
    // Not signed in exits 1, still printing the status.
    out = (error as { stdout?: string }).stdout ?? '';
  }
  try {
    const status = JSON.parse(out) as { loggedIn?: boolean; email?: unknown };
    return { loggedIn: status.loggedIn === true, email: typeof status.email === 'string' ? status.email : null };
  } catch {
    return { loggedIn: false, email: null };
  }
}

/** Removes the sign-in from the person's folder: `claude auth logout`. */
export async function signOutOfClaude(userId: number): Promise<void> {
  cancelSignIn(userId);
  await claudeAuth(userId, ['logout']);
}

// ---------------------------------------------------------------- helpers

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
