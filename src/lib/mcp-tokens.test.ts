import { beforeAll, describe, expect, it } from 'vitest';

// Before anything imports the db, so it opens a throwaway in-memory database.
process.env.DATABASE_PATH = ':memory:';

let lib: typeof import('./mcp-tokens');

beforeAll(async () => {
  const { applyMigrations } = await import('../db/migrate');
  applyMigrations();
  const { db } = await import('../db');
  const { users } = await import('../db/schema');
  db.insert(users).values({ id: 1, username: 'alice', passwordHash: 'x' }).run();
  lib = await import('./mcp-tokens');
});

// This is also what a claude.ai custom connector sends with its "API key"
// sign-in set to "Authorization: Bearer".
describe('MCP tokens', () => {
  it('issues a token that authenticates as its owner until revoked', async () => {
    const token = await lib.createMcpToken(1, 'claude.ai', 'Europe/London');
    expect(token).toMatch(/^calmcp_/);

    const caller = await lib.authenticateMcpRequest(`Bearer ${token}`);
    expect(caller).toMatchObject({ userId: 1, username: 'alice', timeZone: 'Europe/London' });

    const [view] = await lib.listMcpTokens(1);
    expect(view.lastUsedAt).not.toBeNull();
    expect(token.startsWith(view.tokenPrefix)).toBe(true);

    await lib.revokeMcpToken(1, caller!.tokenId!);
    expect(await lib.authenticateMcpRequest(`Bearer ${token}`)).toBeNull();
  });

  it('rejects missing, malformed and unknown tokens', async () => {
    const token = await lib.createMcpToken(1, 'laptop', 'UTC');
    expect(await lib.authenticateMcpRequest(null)).toBeNull();
    expect(await lib.authenticateMcpRequest(token)).toBeNull();
    expect(await lib.authenticateMcpRequest(`Bearer ${token}x`)).toBeNull();
    expect(await lib.authenticateMcpRequest('Bearer calmcp_nope')).toBeNull();
  });
});
