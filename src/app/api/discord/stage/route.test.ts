import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const parsedEvent = { start: '2026-12-11 10:00:00', end: '2026-12-11 11:00:00', title: 'study', tag: '', line: '10 study' };

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/discord-link', () => ({
  isAuthorizedBotRequest: () => true,
  resolveLinkedUser: async () => ({ userId: 1, username: 'test', timeZone: 'UTC', postMarker: 1 }),
}));
vi.mock('@/lib/discord-log', () => ({
  parseLogText: vi.fn(async () => ({ events: [parsedEvent], dateUsed: '2026-12-11', skipped: [], warnings: [] })),
  stageLogForUser: vi.fn(async () => ({ success: true, count: 1, dateUsed: '2026-12-11', warnings: [], events: [parsedEvent] })),
}));
vi.mock('@/lib/discord-markers', () => ({ recordStage: vi.fn() }));

const { POST } = await import('./route');
const { parseLogText, stageLogForUser } = await import('@/lib/discord-log');
const { recordStage } = await import('@/lib/discord-markers');

const post = (body: object) =>
  POST(new NextRequest('http://localhost/api/discord/stage', { method: 'POST', body: JSON.stringify(body) }));

describe('POST /api/discord/stage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('only parses on a dry run', async () => {
    const response = await post({ discordUserId: 'd1', channelId: 'c1', text: '10 study\n11 lunch', dryRun: true });
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(parseLogText).toHaveBeenCalled();
    expect(stageLogForUser).not.toHaveBeenCalled();
    expect(recordStage).not.toHaveBeenCalled();
    expect(json).toMatchObject({ count: 1, postMarker: false, events: [{ title: 'study', line: '10 study' }] });
  });

  it('stages and records the marker otherwise', async () => {
    const response = await post({ discordUserId: 'd1', channelId: 'c1', text: '10 study\n11 lunch' });

    expect(response.status).toBe(200);
    expect(stageLogForUser).toHaveBeenCalled();
    expect(recordStage).toHaveBeenCalledWith(1, 'c1');
  });
});
