import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Before anything imports the db, so it opens a throwaway in-memory database.
process.env.DATABASE_PATH = ':memory:';

type Lib = typeof import('./discord-messages');
let lib: Lib;
let db: typeof import('../db').db;
let schema: typeof import('../db/schema');

beforeAll(async () => {
  const { applyMigrations } = await import('../db/migrate');
  applyMigrations();
  ({ db } = await import('../db'));
  schema = await import('../db/schema');
  lib = await import('./discord-messages');
  db.insert(schema.users).values([
    { id: 1, username: 'alice', passwordHash: 'x' },
    { id: 2, username: 'bob', passwordHash: 'x' },
  ]).run();
});

beforeEach(() => {
  db.delete(schema.discordMessages).run();
  db.delete(schema.discordLinks).run();
});

const at = (iso: string) => new Date(iso);
const link = (discordUserId: string, userId = 1) =>
  db.insert(schema.discordLinks).values({ discordUserId, discordUsername: `${discordUserId}-name`, userId }).run();

describe('queueDiscordMessage', () => {
  it('refuses a user with no linked Discord account', () => {
    expect(lib.queueDiscordMessage(1, 'hi')).toEqual({ queued: false, reason: 'not_linked' });
    expect(lib.listUndeliveredMessages()).toEqual([]);
  });

  it('queues for the most recently linked account', () => {
    link('111');
    link('222');
    const result = lib.queueDiscordMessage(1, 'done', at('2026-12-12T10:00:00Z'));
    expect(result).toEqual({ queued: true, discordUsername: '222-name', sentThisHour: 1 });
    expect(lib.listUndeliveredMessages(at('2026-12-12T10:00:05Z'))).toMatchObject([{ discordUserId: '222', text: 'done' }]);
  });

  it('caps each user at MESSAGES_PER_HOUR in a rolling hour, delivered or not', () => {
    link('111');
    link('333', 2);
    for (let i = 0; i < lib.MESSAGES_PER_HOUR; i++) {
      const r = lib.queueDiscordMessage(1, `m${i}`, at(`2026-12-12T10:0${i}:00Z`));
      expect(r).toMatchObject({ queued: true, sentThisHour: i + 1 });
    }
    lib.markMessagesDelivered(lib.listUndeliveredMessages(at('2026-12-12T10:05:00Z')).map((m) => m.id));

    expect(lib.queueDiscordMessage(1, 'one too many', at('2026-12-12T10:30:00Z'))).toEqual({
      queued: false,
      reason: 'rate_limited',
      retryAt: '2026-12-12T11:00:00.000Z',
    });
    // Another user's allowance is their own.
    expect(lib.queueDiscordMessage(2, 'hi', at('2026-12-12T10:30:00Z'))).toMatchObject({ queued: true });
    // Once the first has aged out, one more fits.
    expect(lib.queueDiscordMessage(1, 'later', at('2026-12-12T11:00:00Z'))).toMatchObject({ queued: true, sentThisHour: 5 });
    expect(lib.queueDiscordMessage(1, 'again', at('2026-12-12T11:00:30Z'))).toMatchObject({ reason: 'rate_limited' });
  });
});

describe('delivery', () => {
  it('lists only undelivered messages, oldest first, and acknowledges them', () => {
    link('111');
    lib.queueDiscordMessage(1, 'first', at('2026-12-12T10:00:00Z'));
    lib.queueDiscordMessage(1, 'second', at('2026-12-12T10:01:00Z'));
    const pending = lib.listUndeliveredMessages(at('2026-12-12T10:02:00Z'));
    expect(pending.map((m) => m.text)).toEqual(['first', 'second']);

    lib.markMessagesDelivered([pending[0].id]);
    expect(lib.listUndeliveredMessages(at('2026-12-12T10:02:00Z')).map((m) => m.text)).toEqual(['second']);
  });

  it('drops a message the bot has not delivered within the hour', () => {
    link('111');
    lib.queueDiscordMessage(1, 'stale', at('2026-12-12T10:00:00Z'));
    expect(lib.listUndeliveredMessages(at('2026-12-12T11:00:01Z'))).toEqual([]);
  });
});
