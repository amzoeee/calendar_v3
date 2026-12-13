// Lists a signed-in person's claude.ai connectors for Settings, from a Claude
// Code process that loads them all (and is closed right after).

import path from 'node:path';
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk/core';
import { connectorsFromStatus, waitForListing, type ListedConnector } from './connectors';
import { claudeEnv } from './home';

// Connectors connect in a second or few; one that hasn't by then is listed as pending.
const LISTING_WAIT_MS = 8_000;

export interface Listing {
  connectors: ListedConnector[];
  /** The signed-in account's email, as the process sees it; null when it couldn't say. */
  email: string | null;
  ms: number;
}

export async function listConnectors(userId: number): Promise<Listing> {
  const started = Date.now();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  async function* nothing(): AsyncGenerator<SDKUserMessage> {
    await held;
  }
  const env = claudeEnv(userId, { kind: 'login' }, { connectors: true });
  const q = query({
    prompt: nothing(),
    options: {
      cwd: path.join(env.CLAUDE_CONFIG_DIR, 'work'),
      env,
      tools: [],
      mcpServers: {},
      settingSources: [],
      // Not strict: this process is the one that loads the whole list.
      strictMcpConfig: false,
      persistSession: false,
    },
  });
  void (async () => {
    try {
      for await (const message of q) void message;
    } catch {
      // Closed: nothing to report.
    }
  })();
  try {
    const statuses = await waitForListing(q, LISTING_WAIT_MS);
    const connectors = connectorsFromStatus(statuses);
    const unreadable = statuses.filter((s) => s.scope === 'claudeai' && !connectors.some((c) => c.name === s.name));
    if (unreadable.length) console.warn(`[claude] connectors without a claude.ai id and address, left out: ${unreadable.map((s) => s.name).join(', ')}`);
    const account = await q.accountInfo().catch(() => null);
    const ms = Date.now() - started;
    const tools = connectors.reduce((n, c) => n + c.readTools.length + c.otherTools.length, 0);
    console.log(`[claude] listed ${connectors.length} connectors (${tools} tools) for user ${userId} in ${ms} ms`);
    return { connectors, email: account?.email ?? null, ms };
  } finally {
    release();
    q.close();
  }
}
