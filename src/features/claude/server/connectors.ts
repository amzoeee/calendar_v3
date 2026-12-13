// claude.ai connectors (Slack, Gmail, Google Calendar, ...) for Claude in
// Discord. They need the person signed in with Claude: a setup-token can't
// load them.
//
// Settings lists them from a Claude Code process that loads them all, and
// the person turns each one on. A run then gets only the ones that are on,
// each passed to Claude Code by its claude.ai id and address, and with
// strictMcpConfig nothing else loads: the others never reach the process.
// Of a connector's tools, Claude may use only the ones that only read.

import type { McpServerStatus, Query } from '@anthropic-ai/claude-agent-sdk/core';
import type { ClaudeConnectorView } from '../models';

/** One of the person's connectors, as saved with their Claude settings. */
export interface SavedConnector {
  /** claude.ai's id for it. */
  id: string;
  /** As Claude Code names it, e.g. "claude.ai Slack 1e3144ab". */
  name: string;
  /** Where Claude Code reaches it through claude.ai. */
  url: string;
  on: boolean;
  /** Its tools that only read, which Claude may use. */
  readTools: string[];
  /** Its other tools, kept from Claude. */
  otherTools: string[];
}

/** A connector in a fresh listing, with how it stands right now. */
export interface ListedConnector extends Omit<SavedConnector, 'on'> {
  status: McpServerStatus['status'];
}

/** The name without Claude Code's "claude.ai " in front: "Slack 1e3144ab". */
export function connectorLabel(name: string): string {
  return name.replace(/^claude\.ai\s+/i, '').trim() || name;
}

// ---------------------------------------------------------------- read-only

// A tool whose name has one of these words does something, whatever it says
// about itself.
const WRITE_WORDS = new Set([
  'send', 'post', 'create', 'update', 'delete', 'remove', 'write', 'edit', 'add', 'insert', 'upload', 'share', 'move',
  'trash', 'archive', 'draft', 'reply', 'forward', 'schedule', 'invite', 'respond', 'set', 'modify', 'append', 'copy',
  'rename', 'mark', 'unmark', 'label', 'unlabel', 'react', 'approve', 'cancel', 'complete', 'close', 'publish', 'submit',
  'request', 'clear', 'patch', 'put', 'save', 'restore', 'untrash', 'apply', 'assign', 'comment', 'run', 'execute',
]);
// Without a readOnly annotation, a tool must have one of these to count as reading.
const READ_WORDS = new Set(['search', 'read', 'get', 'list', 'fetch']);

/** "slack_search_publicAndPrivate" -> ["slack", "search", "public", "and", "private"] */
function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

type StatusTool = NonNullable<McpServerStatus['tools']>[number];

/**
 * Whether Claude may use a connector tool: its server marks it read-only (the
 * MCP readOnlyHint, which Claude Code reports), or, when the server doesn't
 * say, its name says it searches, reads, gets, lists or fetches. A name that
 * sends, posts, creates, updates or deletes is never allowed, and neither is
 * a name Claude Code would have to rewrite.
 */
export function isReadOnlyTool(tool: Pick<StatusTool, 'name' | 'annotations'>): boolean {
  if (!/^[A-Za-z0-9_-]+$/.test(tool.name)) return false;
  const named = words(tool.name);
  if (named.some((w) => WRITE_WORDS.has(w))) return false;
  const said = tool.annotations;
  if (said?.destructive) return false;
  if (said?.readOnly !== undefined) return said.readOnly;
  return named.some((w) => READ_WORDS.has(w));
}

// ---------------------------------------------------------------- a run's connectors

/**
 * The MCP server name each connector that's on gets in a run, from its label:
 * "Slack 1e3144ab" -> "Slack_1e3144ab". Claude sees it in front of each tool.
 */
export function serverKeys(connectors: SavedConnector[]): Map<string, SavedConnector> {
  const keys = new Map<string, SavedConnector>();
  for (const c of connectors.filter((c) => c.on)) {
    const base = connectorLabel(c.name).replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'connector';
    let key = base;
    for (let n = 2; keys.has(key) || key === 'trackurtime'; n++) key = `${base}_${n}`;
    keys.set(key, c);
  }
  return keys;
}

/** A claude.ai connector as Claude Code takes it in mcpServers (not in the SDK's types, see the runner). */
export interface ClaudeAiProxyServer {
  type: 'claudeai-proxy';
  url: string;
  id: string;
}

/** What a run passes Claude Code for the connectors that are on. */
export interface RunConnectors {
  servers: Record<string, ClaudeAiProxyServer>;
  /** Their read-only tools, as allowedTools entries. */
  allowed: string[];
  /** Their other tools, as disallowedTools entries, so Claude doesn't see them. */
  disallowed: string[];
  /** Each server name's label, for saying which one didn't connect. */
  labels: Record<string, string>;
}

export function runConnectors(connectors: SavedConnector[]): RunConnectors {
  const out: RunConnectors = { servers: {}, allowed: [], disallowed: [], labels: {} };
  for (const [key, c] of serverKeys(connectors)) {
    out.servers[key] = { type: 'claudeai-proxy', url: c.url, id: c.id };
    out.labels[key] = connectorLabel(c.name);
    out.allowed.push(...c.readTools.map((t) => `mcp__${key}__${t}`));
    out.disallowed.push(...c.otherTools.map((t) => `mcp__${key}__${t}`));
  }
  return out;
}

// ---------------------------------------------------------------- saved list

/** The saved connectors, read leniently: anything malformed is dropped. */
export function readSaved(json: string | null | undefined): SavedConnector[] {
  try {
    const list: unknown = JSON.parse(json || '[]');
    if (!Array.isArray(list)) return [];
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);
    return list
      .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string' && typeof c.url === 'string')
      .map((c) => ({ id: c.id, name: c.name, url: c.url, on: c.on === true, readTools: strings(c.readTools), otherTools: strings(c.otherTools) }));
  } catch {
    return [];
  }
}

/**
 * The saved list after a fresh listing: what's listed, in its order, each
 * keeping whether it was on (a new one starts off). A connector that didn't
 * connect this time lists no tools, so it keeps the tools saved before.
 */
export function mergeListing(saved: SavedConnector[], listed: ListedConnector[]): SavedConnector[] {
  const before = new Map(saved.map((c) => [c.id, c]));
  return listed.map(({ status, ...c }) => {
    const old = before.get(c.id);
    const tools = status === 'connected' || !old ? { readTools: c.readTools, otherTools: c.otherTools } : { readTools: old.readTools, otherTools: old.otherTools };
    return { id: c.id, name: c.name, url: c.url, on: old?.on ?? false, ...tools };
  });
}

export function connectorViews(saved: SavedConnector[], listed: ListedConnector[] = []): ClaudeConnectorView[] {
  const status = new Map(listed.map((c) => [c.id, c.status]));
  return saved.map((c) => ({
    id: c.id,
    label: connectorLabel(c.name),
    on: c.on,
    readTools: c.readTools.length,
    otherTools: c.otherTools.length,
    ...(status.has(c.id) ? { status: status.get(c.id) } : {}),
  }));
}

/** Reads the connectors out of a Claude Code process's MCP status. */
export function connectorsFromStatus(statuses: McpServerStatus[]): ListedConnector[] {
  const listed: ListedConnector[] = [];
  for (const s of statuses) {
    const config = s.config;
    if (!config || !('type' in config) || config.type !== 'claudeai-proxy') continue;
    const tools = s.tools ?? [];
    listed.push({
      id: config.id,
      name: s.name,
      url: config.url,
      status: s.status,
      readTools: tools.filter(isReadOnlyTool).map((t) => t.name),
      otherTools: tools.filter((t) => !isReadOnlyTool(t)).map((t) => t.name),
    });
  }
  return listed.sort((a, b) => connectorLabel(a.name).localeCompare(connectorLabel(b.name)));
}

// ---------------------------------------------------------------- readiness

/** Connectors connect in the background after start-up; this is how long a prompt waits for them. */
export const CONNECTOR_WAIT_MS = 5_000;
const POLL_MS = 150;

export interface Readiness {
  /** Server names that connected. */
  ready: string[];
  /** Server names that failed, need signing in again on claude.ai, or were still connecting at the cap. */
  unavailable: string[];
  /** Any other server the process reports, besides the in-process ones: none is expected. */
  others: string[];
  waitedMs: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Waits until each of `names` has connected or given up, at most `capMs`.
 * Claude Code reports a server as pending while it connects, and reports
 * nothing at all for a moment after start-up.
 */
export async function waitForConnectors(
  q: Pick<Query, 'mcpServerStatus'>,
  names: string[],
  capMs = CONNECTOR_WAIT_MS,
  inProcess: string[] = [],
): Promise<Readiness> {
  const started = Date.now();
  let statuses: McpServerStatus[] = [];
  for (;;) {
    // A process that can't answer has died or failed to start: the run finds out why.
    let gone = false;
    statuses = await q.mcpServerStatus().catch(() => ((gone = true), statuses));
    const of = (name: string) => statuses.find((s) => s.name === name)?.status;
    const settled = names.every((name) => {
      const status = of(name);
      return status !== undefined && status !== 'pending';
    });
    if (gone || settled || Date.now() - started >= capMs) {
      const ready = names.filter((name) => of(name) === 'connected');
      const others = statuses.map((s) => s.name).filter((name) => !names.includes(name) && !inProcess.includes(name));
      return { ready, unavailable: names.filter((name) => !ready.includes(name)), others, waitedMs: Date.now() - started };
    }
    await sleep(POLL_MS);
  }
}

/**
 * Like waitForConnectors, for a process loading the person's whole list,
 * whose names aren't known before: until it lists something and none of it
 * is pending.
 */
export async function waitForListing(q: Pick<Query, 'mcpServerStatus'>, capMs: number): Promise<McpServerStatus[]> {
  const started = Date.now();
  let statuses: McpServerStatus[] = [];
  for (;;) {
    let gone = false;
    statuses = await q.mcpServerStatus().catch(() => ((gone = true), statuses));
    if (gone) return statuses;
    const listed = statuses.filter((s) => s.config && 'type' in s.config && s.config.type === 'claudeai-proxy');
    if ((listed.length > 0 && listed.every((s) => s.status !== 'pending')) || Date.now() - started >= capMs) return statuses;
    await sleep(POLL_MS);
  }
}
