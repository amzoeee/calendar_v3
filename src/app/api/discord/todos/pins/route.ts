import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedBotRequest } from '@/lib/discord-link';
import { acknowledgePin, listStalePins } from '@/lib/discord-todos';

// The bot polls this, like the --- markers, for pinned lists that no longer
// match: a task changed (from Discord or the web) or the day rolled over.
export async function GET(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ pins: await listStalePins() });
}

// After editing one. `messageId` is set when the old message was gone and
// the bot posted a new one.
export async function POST(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { discordUserId?: unknown; version?: unknown; day?: unknown; messageId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body' }, { status: 400 });
  }

  if (typeof body.discordUserId !== 'string' || !Number.isSafeInteger(body.version) || typeof body.day !== 'string') {
    return NextResponse.json({ error: 'discordUserId, version and day are required' }, { status: 400 });
  }

  await acknowledgePin(
    body.discordUserId,
    body.version as number,
    body.day,
    typeof body.messageId === 'string' ? body.messageId : null,
  );
  return new NextResponse(null, { status: 204 });
}
