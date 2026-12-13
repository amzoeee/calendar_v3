import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedBotRequest } from '@/lib/discord-link';
import { acknowledgePins, listStalePins } from '@/lib/discord-todos';

// The bot polls this, like the --- markers, for pinned lists that no longer
// match: a task changed (from Discord or the web), the day rolled over, or
// the link is new.
export async function GET(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ pins: await listStalePins() });
}

// After syncing someone's two lists: where each one is now, and why the
// channel one couldn't be pinned if it couldn't.
export async function POST(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body' }, { status: 400 });
  }

  if (typeof body.discordUserId !== 'string' || !Number.isSafeInteger(body.version) || typeof body.day !== 'string') {
    return NextResponse.json({ error: 'discordUserId, version and day are required' }, { status: 400 });
  }
  const channel = body.channel as { channelId?: unknown; messageId?: unknown } | null | undefined;
  const validChannel =
    channel == null || (typeof channel.channelId === 'string' && typeof channel.messageId === 'string');
  if (!validChannel) {
    return NextResponse.json({ error: 'channel must be null or have channelId and messageId' }, { status: 400 });
  }
  const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

  await acknowledgePins(body.discordUserId, body.version as number, body.day, {
    channel: channel ? { channelId: channel.channelId as string, messageId: channel.messageId as string } : null,
    channelError: text(body.channelError),
    dmMessageId: text(body.dmMessageId),
  });
  return new NextResponse(null, { status: 204 });
}
