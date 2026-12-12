import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedBotRequest } from '@/lib/discord-link';
import { listUndeliveredMessages, markMessagesDelivered } from '@/lib/discord-messages';

// The bot polls this for messages the MCP tool message_me_on_discord queued,
// DMs each one, then acknowledges them below. Same shape as the markers route.
export async function GET(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return NextResponse.json({ messages: listUndeliveredMessages() });
}

// Acknowledged only after the DM is sent, so one that fails is retried on the
// next poll until it's an hour old.
export async function POST(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { ids?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body' }, { status: 400 });
  }

  const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === 'number') : [];
  markMessagesDelivered(ids);

  return NextResponse.json({ acknowledged: ids.length });
}
