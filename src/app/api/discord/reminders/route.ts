import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedBotRequest, listReminders, setReminder } from '@/lib/discord-link';

// The bot loads these on startup to re-arm its timers.
export async function GET(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ reminders: await listReminders() });
}

// Set by /remind-log and /remind-fetch. minutes null turns it off.
export async function POST(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { discordUserId?: unknown; kind?: unknown; minutes?: unknown; channelId?: unknown; persistent?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body' }, { status: 400 });
  }

  const discordUserId = typeof body.discordUserId === 'string' ? body.discordUserId : '';
  if (!discordUserId) {
    return NextResponse.json({ error: 'discordUserId is required' }, { status: 400 });
  }
  if (body.kind !== 'log' && body.kind !== 'fetch') {
    return NextResponse.json({ error: 'kind must be "log" or "fetch"' }, { status: 400 });
  }
  const minutes = body.minutes;
  if (minutes !== null && !(Number.isSafeInteger(minutes) && (minutes as number) >= 1)) {
    return NextResponse.json({ error: 'minutes must be null or a whole number of at least 1' }, { status: 400 });
  }
  const channelId = typeof body.channelId === 'string' ? body.channelId : '';
  if (minutes !== null && !channelId) {
    return NextResponse.json({ error: 'channelId is required' }, { status: 400 });
  }

  if (body.persistent !== undefined && typeof body.persistent !== 'boolean') {
    return NextResponse.json({ error: 'persistent must be a boolean' }, { status: 400 });
  }
  const persistent = body.persistent ?? true;

  const linked = await setReminder(discordUserId, body.kind, minutes as number | null, channelId || null, persistent);
  if (!linked) {
    return NextResponse.json({ error: 'not_linked' }, { status: 403 });
  }

  return NextResponse.json({ kind: body.kind, minutes, persistent });
}
