// Each person's Claude Code folder, and the environment every Claude Code
// process of theirs starts with: a run, the sign-in, or listing connectors.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** How a person's Claude reaches their plan. */
export type ClaudeAuth =
  // A `claude setup-token` token, handed to the process.
  | { kind: 'token'; token: string }
  // A claude.ai sign-in Claude Code keeps in the person's folder and renews
  // itself (a file on Linux, the keychain on macOS). Needed for connectors.
  | { kind: 'login' };

// Variables the Claude Code process may need from ours. Everything else,
// any ANTHROPIC_API_KEY included, stays out, so the person's own token or
// sign-in is the only credential it can see. USER and LOGNAME are for the
// macOS keychain, where a sign-in is kept.
const PASSED_ENV = ['PATH', 'TMPDIR', 'LANG', 'USER', 'LOGNAME', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'];

/**
 * Where every person's config folder lives: beside the database when it has
 * a folder of its own (the Docker volume), so a sign-in survives a new
 * image, else in the temp folder.
 */
export function claudeRoot(): string {
  const dbPath = process.env.DATABASE_PATH;
  if (dbPath && path.isAbsolute(dbPath)) return path.join(path.dirname(dbPath), 'claude');
  return path.join(os.tmpdir(), 'trackurtime-claude');
}

/**
 * A config folder per person, so the two never share Claude Code state. Kept
 * conversations go in its projects/ folder, and the images in them in its
 * tmp/ folder (Claude Code's own temp folder, which must be private).
 */
export function claudeHome(userId: number): string {
  return path.join(claudeRoot(), `user-${userId}`);
}

/** The person's folder, made if it isn't there yet. */
export function homeFor(userId: number): string {
  const dir = claudeHome(userId);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dir, 'work'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tmp'), { recursive: true, mode: 0o700 });
  return dir;
}

/**
 * The environment for one of the person's Claude Code processes. With a
 * token, the token goes in; with a sign-in, nothing does, and Claude Code
 * reads the sign-in from the folder. `connectors` lets claude.ai connectors
 * load, which takes a sign-in.
 */
export function claudeEnv(userId: number, auth: ClaudeAuth | null, { connectors = false } = {}): Record<string, string> {
  const home = homeFor(userId);
  const passed = Object.fromEntries(PASSED_ENV.filter((k) => process.env[k]).map((k) => [k, process.env[k]!]));
  return {
    ...passed,
    // On macOS Claude Code keeps a sign-in in the login keychain, which it
    // finds under the real home folder; another HOME makes macOS ask to create
    // a keychain. CLAUDE_CONFIG_DIR still keeps each person's files, and their
    // keychain entry, apart. Elsewhere a sign-in is a file in CLAUDE_CONFIG_DIR.
    HOME: process.platform === 'darwin' ? os.homedir() : home,
    CLAUDE_CONFIG_DIR: home,
    CLAUDE_CODE_TMPDIR: path.join(home, 'tmp'),
    ...(auth?.kind === 'token' ? { CLAUDE_CODE_OAUTH_TOKEN: auth.token } : {}),
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    // Not set with connectors: loading them was proven without it, and
    // nothing says whether it holds back the claude.ai connector list.
    ...(connectors ? {} : { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }),
    ENABLE_CLAUDEAI_MCP_SERVERS: connectors ? 'true' : 'false',
    // A few quick retries for a busy API; a usage limit isn't retried.
    CLAUDE_CODE_MAX_RETRIES: '2',
    CLAUDE_AGENT_SDK_CLIENT_APP: 'trackurtime',
  };
}
