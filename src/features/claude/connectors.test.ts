import { describe, expect, it, vi } from 'vitest';
import type { McpServerStatus } from '@anthropic-ai/claude-agent-sdk/core';
import {
  connectorLabel,
  connectorsFromStatus,
  isReadOnlyTool,
  mergeListing,
  readSaved,
  runConnectors,
  waitForConnectors,
  type SavedConnector,
} from './server/connectors';

// Which connectors a run loads and which of their tools Claude may use, and
// the wait for them to connect. The Slack tool names are the ones its
// claude.ai connector serves; which carry annotations is made up, to cover
// each case.

const slackTools = [
  { name: 'slack_search_public_and_private', annotations: { readOnly: true } },
  { name: 'slack_read_channel', annotations: { readOnly: true } },
  { name: 'slack_read_thread' },
  { name: 'slack_search_users' },
  { name: 'slack_send_message', annotations: { readOnly: false } },
  { name: 'slack_send_message_draft' },
  { name: 'slack_schedule_message' },
  { name: 'slack_add_reaction' },
  { name: 'slack_update_canvas' },
];

describe('read-only tools', () => {
  it('goes by the readOnly annotation, and by the name only when there is none', () => {
    expect(slackTools.filter(isReadOnlyTool).map((t) => t.name)).toEqual([
      'slack_search_public_and_private',
      'slack_read_channel',
      'slack_read_thread',
      'slack_search_users',
    ]);
    // Annotated read-only without a read word: trusted.
    expect(isReadOnlyTool({ name: 'suggest_time', annotations: { readOnly: true } })).toBe(true);
    // Not annotated and no read word: not trusted.
    expect(isReadOnlyTool({ name: 'suggest_time' })).toBe(false);
    expect(isReadOnlyTool({ name: 'get_event', annotations: { readOnly: false } })).toBe(false);
    expect(isReadOnlyTool({ name: 'list_events', annotations: { destructive: true } })).toBe(false);
  });

  it('never trusts a name that sends, posts, creates, updates or deletes, whatever it says', () => {
    for (const name of ['send_message', 'create_draft', 'update_event', 'delete_event', 'trash_thread', 'postMessage', 'get_or_create_label', 'reply', 'forward']) {
      expect(isReadOnlyTool({ name, annotations: { readOnly: true } }), name).toBe(false);
    }
    // A word inside another word doesn't count: "labels", "reactions".
    expect(isReadOnlyTool({ name: 'list_labels' })).toBe(true);
    expect(isReadOnlyTool({ name: 'slack_get_reactions' })).toBe(true);
  });

  it('turns away a name Claude Code would rewrite', () => {
    expect(isReadOnlyTool({ name: 'search.messages', annotations: { readOnly: true } })).toBe(false);
  });
});

const status = (name: string, id: string, state: McpServerStatus['status'], tools = slackTools): McpServerStatus => ({
  name,
  status: state,
  scope: 'claudeai',
  config: { type: 'claudeai-proxy', url: `https://mcp-proxy.anthropic.com/v1/mcp/${id}`, id },
  tools: state === 'connected' ? tools : undefined,
});

describe('the listing', () => {
  it('reads the claude.ai connectors out of the MCP status, sorted by label', () => {
    const listed = connectorsFromStatus([
      status('claude.ai Slack 1e3144ab', 'mcpsrv_b', 'connected'),
      status('claude.ai Gmail', 'mcpsrv_a', 'needs-auth'),
      { name: 'trackurtime', status: 'connected', scope: 'sdk' },
    ]);
    expect(listed.map((c) => [connectorLabel(c.name), c.status])).toEqual([
      ['Gmail', 'needs-auth'],
      ['Slack 1e3144ab', 'connected'],
    ]);
    expect(listed[1]).toMatchObject({ id: 'mcpsrv_b', readTools: ['slack_search_public_and_private', 'slack_read_channel', 'slack_read_thread', 'slack_search_users'] });
    expect(listed[1].otherTools).toHaveLength(5);
  });

  it('keeps who turned what on; a new one starts off; one that did not connect keeps its tools', () => {
    const saved: SavedConnector[] = [
      { id: 'mcpsrv_a', name: 'claude.ai Gmail', url: 'u', on: true, readTools: ['search_threads'], otherTools: ['send_message'] },
      { id: 'mcpsrv_gone', name: 'claude.ai Notion', url: 'u', on: true, readTools: [], otherTools: [] },
    ];
    const merged = mergeListing(
      saved,
      connectorsFromStatus([status('claude.ai Gmail', 'mcpsrv_a', 'needs-auth'), status('claude.ai Slack 1e3144ab', 'mcpsrv_b', 'connected')]),
    );
    expect(merged.map((c) => [c.id, c.on])).toEqual([
      ['mcpsrv_a', true],
      ['mcpsrv_b', false],
    ]);
    expect(merged[0].readTools).toEqual(['search_threads']);
  });

  it('reads a saved list leniently', () => {
    expect(readSaved('not json')).toEqual([]);
    expect(readSaved('[{"id":"a"},{"id":"b","name":"n","url":"u","on":true,"readTools":["x",1]}]')).toEqual([
      { id: 'b', name: 'n', url: 'u', on: true, readTools: ['x'], otherTools: [] },
    ]);
  });
});

describe('a run’s connectors', () => {
  it('passes only the ones that are on, by id and address, with their read-only tools allowed', () => {
    const run = runConnectors([
      { id: 'mcpsrv_a', name: 'claude.ai Gmail', url: 'https://x/a', on: false, readTools: ['search_threads'], otherTools: [] },
      { id: 'mcpsrv_b', name: 'claude.ai Slack 1e3144ab', url: 'https://x/b', on: true, readTools: ['slack_read_thread'], otherTools: ['slack_send_message'] },
      { id: 'mcpsrv_c', name: 'claude.ai Slack 1e3144ab', url: 'https://x/c', on: true, readTools: [], otherTools: [] },
    ]);
    expect(run.servers).toEqual({
      Slack_1e3144ab: { type: 'claudeai-proxy', url: 'https://x/b', id: 'mcpsrv_b' },
      Slack_1e3144ab_2: { type: 'claudeai-proxy', url: 'https://x/c', id: 'mcpsrv_c' },
    });
    expect(run.allowed).toEqual(['mcp__Slack_1e3144ab__slack_read_thread']);
    expect(run.disallowed).toEqual(['mcp__Slack_1e3144ab__slack_send_message']);
    expect(run.labels.Slack_1e3144ab).toBe('Slack 1e3144ab');
  });
});

describe('waiting for connectors', () => {
  /** A process whose MCP status goes through `steps`, one per poll, then stays on the last. */
  const process = (steps: McpServerStatus[][]) => {
    let i = 0;
    return { mcpServerStatus: vi.fn(async () => steps[Math.min(i++, steps.length - 1)]) };
  };
  const s = (name: string, state: McpServerStatus['status']): McpServerStatus => ({ name, status: state });

  it('waits through nothing listed and pending, then goes', async () => {
    const q = process([[], [s('Slack', 'pending'), s('trackurtime', 'connected')], [s('Slack', 'connected'), s('trackurtime', 'connected')]]);
    const out = await waitForConnectors(q, ['Slack'], 5000, ['trackurtime']);
    expect(out).toMatchObject({ ready: ['Slack'], unavailable: [], others: [] });
    expect(q.mcpServerStatus).toHaveBeenCalledTimes(3);
  });

  it('goes without one that failed or needs signing in again, and says which', async () => {
    const q = process([[s('Slack', 'connected'), s('Gmail', 'needs-auth'), s('Drive', 'failed')]]);
    expect(await waitForConnectors(q, ['Slack', 'Gmail', 'Drive'])).toMatchObject({ ready: ['Slack'], unavailable: ['Gmail', 'Drive'] });
  });

  it('stops at the cap with whatever is still connecting', async () => {
    const q = process([[s('Slack', 'pending')]]);
    const started = Date.now();
    const out = await waitForConnectors(q, ['Slack'], 400);
    expect(Date.now() - started).toBeGreaterThanOrEqual(400);
    expect(out).toMatchObject({ ready: [], unavailable: ['Slack'] });
  });

  it('notices a server it was not given', async () => {
    const q = process([[s('Slack', 'connected'), s('claude.ai Gmail', 'connected')]]);
    expect((await waitForConnectors(q, ['Slack'])).others).toEqual(['claude.ai Gmail']);
  });
});

describe('waiting for connectors on a process that died', () => {
  it('stops at once', async () => {
    const q = { mcpServerStatus: vi.fn(async () => Promise.reject(new Error('ProcessTransport is not ready'))) };
    const started = Date.now();
    expect(await waitForConnectors(q, ['Slack'], 5000)).toMatchObject({ ready: [], unavailable: ['Slack'] });
    expect(Date.now() - started).toBeLessThan(100);
  });
});
