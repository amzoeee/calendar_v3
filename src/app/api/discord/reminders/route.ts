import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedBotRequest, listReminders, setReminder } from '@/lib/discord-link';

// Max 7 days, matching what the bot accepts.
const MAX_MINUTES = 7 * 24 * 60;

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

  let body: { discordUserId?: unknown; kind?: unknown; minutes?: unknown; channelId?: unknown };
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
  if (minutes !== null && !(Number.isInteger(minutes) && (minutes as number) >= 1 && (minutes as number) <= MAX_MINUTES)) {
    return NextResponse.json({ error: `minutes must be null or a whole number from 1 to ${MAX_MINUTES}` }, { status: 400 });
  }
  const channelId = typeof body.channelId === 'string' ? body.channelId : '';
  if (minutes !== null && !channelId) {
    return NextResponse.json({ error: 'channelId is required' }, { status: 400 });
  }

  const linked = await setReminder(discordUserId, body.kind, minutes as number | null, channelId || null);
  if (!linked) {
    return NextResponse.json({ error: 'not_linked' }, { status: 403 });
  }

  return NextResponse.json({ kind: body.kind, minutes });
}
