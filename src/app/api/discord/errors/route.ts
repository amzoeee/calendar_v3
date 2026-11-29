import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedBotRequest, resolveLinkedUser } from '@/lib/discord-link';
import { recordError } from '@/lib/error-log';

// The bot reports its own failures here, for the admin page.
export async function POST(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { discordUserId?: unknown; location?: unknown; message?: unknown; stack?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body' }, { status: 400 });
  }

  if (typeof body.message !== 'string' || !body.message) {
    return NextResponse.json({ error: 'message is required' }, { status: 400 });
  }

  const link = typeof body.discordUserId === 'string' ? await resolveLinkedUser(body.discordUserId) : null;
  recordError({
    source: 'bot',
    location: typeof body.location === 'string' ? body.location : null,
    message: body.message,
    stack: typeof body.stack === 'string' ? body.stack : null,
    userId: link?.userId ?? null,
  });
  return new NextResponse(null, { status: 204 });
}
