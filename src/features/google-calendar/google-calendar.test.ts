import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { FakeGoogle } from './fake-google';

// The whole Google path against a fake that answers like Google does: the
// OAuth code exchange, storing the sealed refresh token in a real (in-memory)
// database built from the migrations, refreshing, revocation, and the MCP
// tools called through an MCP client.

const config = vi.hoisted(() => {
  const c = {
    clientId: '1234-test.apps.googleusercontent.com',
    clientSecret: 'GOCSPX-test-secret',
    redirectUri: 'http://localhost:3000/api/google-calendar/callback',
  };
  process.env.DATABASE_PATH = ':memory:';
  process.env.ENCRYPTION_KEY = 'c'.repeat(64);
  process.env.GOOGLE_CLIENT_ID = c.clientId;
  process.env.GOOGLE_CLIENT_SECRET = c.clientSecret;
  process.env.GOOGLE_REDIRECT_URI = c.redirectUri;
  return c;
});

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const { db } = await import('@/db');
const { applyMigrations } = await import('@/db/migrate');
const { googleCalendarConnections, users } = await import('@/db/schema');
const google = await import('./google');
const connection = await import('./server/connection');
const { buildMcpServer } = await import('@/features/mcp/server');

let fake: FakeGoogle;
let userId: number;

/** Goes through consent and the code exchange, then stores the connection. */
async function connect(scopes = [google.CALENDAR_SCOPE]) {
  const tokens = await google.exchangeCode(config, fake.issueCode(scopes));
  await connection.saveGoogleCalendarConnection(userId, tokens.refreshToken!, 'alice@gmail.com');
  return tokens;
}

async function mcpClient(timeZone = 'America/New_York') {
  const server = buildMcpServer({ tokenId: 1, userId, username: 'alice', timeZone });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientSide);
  return {
    tools: async () => (await client.listTools()).tools.map((t) => t.name),
    call: async (name: string, args: Record<string, unknown>) => {
      const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
      const text = res.content[0].text;
      return res.isError ? { error: text } : JSON.parse(text);
    },
  };
}

beforeAll(() => {
  applyMigrations();
  userId = db.insert(users).values({ username: 'alice', passwordHash: 'x' }).returning().get().id;
});

beforeEach(async () => {
  fake = new FakeGoogle({ ...config, accountEmail: 'alice@gmail.com' });
  vi.stubGlobal('fetch', fake.fetch);
  await db.delete(googleCalendarConnections);
  // Drop any access token cached by an earlier test.
  await connection.disconnectGoogleCalendar(userId);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('OAuth', () => {
  it('asks for offline access to calendar events only, and carries the state', () => {
    const url = new URL(google.authorizationUrl(config, 'state123'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/calendar.events.owned');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('state')).toBe('state123');
    expect(url.searchParams.get('redirect_uri')).toBe(config.redirectUri);
  });

  it('exchanges a code for a refresh token and reports the granted scopes', async () => {
    const tokens = await google.exchangeCode(config, fake.issueCode([google.CALENDAR_SCOPE]));
    expect(tokens.refreshToken).toMatch(/^1\/\/0g/);
    expect(tokens.grantedScopes).toEqual([google.CALENDAR_SCOPE]);
  });

  it('reports a scope the user unticked', async () => {
    const tokens = await google.exchangeCode(config, fake.issueCode([]));
    expect(tokens.grantedScopes).not.toContain(google.CALENDAR_SCOPE);
  });

  it('rejects a code used twice', async () => {
    const code = fake.issueCode([google.CALENDAR_SCOPE]);
    await google.exchangeCode(config, code);
    await expect(google.exchangeCode(config, code)).rejects.toThrow(/invalid_grant/);
  });

  it('rejects the wrong client secret', async () => {
    await expect(google.exchangeCode({ ...config, clientSecret: 'nope' }, fake.issueCode([google.CALENDAR_SCOPE]))).rejects.toThrow(
      /invalid_client/,
    );
  });
});

describe('connection', () => {
  it('stores the refresh token sealed, never in the clear', async () => {
    const { refreshToken } = await connect();
    const [row] = await db.select().from(googleCalendarConnections);
    expect(row.refreshToken).not.toContain(refreshToken!);
    expect(row.refreshToken.startsWith('v1.')).toBe(true);
    expect(await connection.getGoogleCalendarConnection(userId)).toEqual({ accountName: 'alice@gmail.com', calendarId: 'primary' });
  });

  it('refreshes once, then reuses the access token', async () => {
    await connect();
    const range = { timeMin: '2026-12-01T00:00:00Z', timeMax: '2026-12-31T00:00:00Z', maxResults: 10 };
    await connection.withGoogleCalendar(userId, (api) => api.listEvents(range));
    await connection.withGoogleCalendar(userId, (api) => api.listEvents(range));
    expect(fake.requests.filter((r) => r === 'POST oauth2.googleapis.com/token')).toHaveLength(2); // code exchange + one refresh
  });

  it('disconnects and says so when Google has revoked or expired the refresh token', async () => {
    await connect();
    const range = { timeMin: '2026-12-01T00:00:00Z', timeMax: '2026-12-31T00:00:00Z', maxResults: 10 };
    await connection.withGoogleCalendar(userId, (api) => api.listEvents(range)); // caches an access token

    fake.revokeAllGrants();
    await expect(connection.withGoogleCalendar(userId, (api) => api.listEvents(range))).rejects.toThrow(
      /no longer accepts.*Settings → Google Calendar/,
    );
    expect(await connection.getGoogleCalendarConnection(userId)).toBeNull();
  });

  it('Disconnect revokes the grant at Google and deletes the row', async () => {
    await connect();
    expect(fake.liveGrantCount()).toBe(1);
    expect(await connection.disconnectGoogleCalendar(userId)).toEqual({ revoked: true });
    expect(fake.liveGrantCount()).toBe(0);
    expect(await connection.getGoogleCalendarConnection(userId)).toBeNull();
  });

  it('Disconnect still deletes the row when Google had already revoked it', async () => {
    await connect();
    fake.revokeAllGrants();
    expect(await connection.disconnectGoogleCalendar(userId)).toEqual({ revoked: false });
    expect(await connection.getGoogleCalendarConnection(userId)).toBeNull();
  });
});

describe('MCP tools', () => {
  it('are listed, and tell the model when the user has not connected', async () => {
    const mcp = await mcpClient();
    expect(await mcp.tools()).toEqual(expect.arrayContaining(['get_calendar_events', 'create_calendar_event', 'delete_calendar_event']));
    const res = await mcp.call('get_calendar_events', { start: '2026-12-14', end: '2026-12-15' });
    expect(res.error).toMatch(/hasn't connected Google Calendar.*Settings → Google Calendar/);
  });

  it('create, read and delete round-trip in the token\'s timezone', async () => {
    await connect();
    const mcp = await mcpClient('America/New_York');

    const { created } = await mcp.call('create_calendar_event', {
      title: 'Dentist',
      start: '2026-12-14T10:00',
      end: '2026-12-14T11:30',
      location: '12 Main St',
      description: 'bring forms',
    });
    expect(created).toMatchObject({
      title: 'Dentist',
      start: '2026-12-14T10:00-05:00',
      end: '2026-12-14T11:30-05:00',
      location: '12 Main St',
      description: 'bring forms',
    });
    expect(created.id).toBeTruthy();
    expect(created.link).toMatch(/^https:\/\/www\.google\.com\/calendar\/event\?eid=/);

    // What Google received: an exact instant, plus the zone to show it in.
    const stored = fake.events.get(created.id)!;
    expect(stored.start).toEqual({ dateTime: '2026-12-14T15:00:00.000Z', timeZone: 'America/New_York' });

    // Same instant, read through a token in another zone.
    const la = await mcpClient('America/Los_Angeles');
    const { events } = await la.call('get_calendar_events', { start: '2026-12-14', end: '2026-12-15' });
    expect(events).toEqual([{ id: created.id, title: 'Dentist', start: '2026-12-14T07:00-08:00', end: '2026-12-14T08:30-08:00', location: '12 Main St' }]);

    const { deleted } = await mcp.call('delete_calendar_event', { id: created.id });
    expect(deleted).toMatchObject({ id: created.id, title: 'Dentist', start: '2026-12-14T10:00-05:00', description: 'bring forms' });
    expect((await mcp.call('get_calendar_events', { start: '2026-12-14', end: '2026-12-15' })).events).toEqual([]);

    expect((await mcp.call('delete_calendar_event', { id: created.id })).error).toMatch(/already deleted/);
    expect((await mcp.call('delete_calendar_event', { id: 'nope' })).error).toMatch(/No Google Calendar event/);
  });

  it('shows all-day events as dates and pages through long ranges', async () => {
    await connect();
    fake.events.set('allday', {
      id: 'allday',
      status: 'confirmed',
      summary: 'Holiday',
      start: { date: '2026-12-25' },
      end: { date: '2026-12-26' },
      created: '',
      updated: '',
    });
    for (let i = 0; i < 300; i++) {
      const start = new Date(Date.UTC(2026, 11, 1, 12) + i * 60_000).toISOString();
      fake.events.set(`e${i}`, { id: `e${i}`, status: 'confirmed', summary: `e${i}`, start: { dateTime: start }, end: { dateTime: start.replace(':00.000Z', ':30.000Z') }, created: '', updated: '' });
    }
    const mcp = await mcpClient('UTC');
    const { events, truncated } = await mcp.call('get_calendar_events', { start: '2026-12-01', end: '2027-01-01' });
    expect(events).toHaveLength(301);
    expect(truncated).toBeUndefined();
    expect(events.at(-1)).toEqual({ id: 'allday', title: 'Holiday', start: '2026-12-25', end: '2026-12-26', all_day: true });
  });

  it('rejects an end before the start without calling Google', async () => {
    await connect();
    const mcp = await mcpClient();
    const before = fake.requests.length;
    const res = await mcp.call('create_calendar_event', { title: 'x', start: '2026-12-14T11:00', end: '2026-12-14T10:00' });
    expect(res.error).toMatch(/`end` must be after `start`/);
    expect(fake.requests.length).toBe(before);
  });

  it('reports a revoked connection to the model and drops it', async () => {
    await connect();
    fake.revokeAllGrants();
    const mcp = await mcpClient();
    const res = await mcp.call('create_calendar_event', { title: 'x', start: '2026-12-14T10:00', end: '2026-12-14T11:00' });
    expect(res.error).toMatch(/revoked or expired/);
    expect(await connection.getGoogleCalendarConnection(userId)).toBeNull();
  });
});
