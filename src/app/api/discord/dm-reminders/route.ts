import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedBotRequest } from '@/lib/discord-link';
import { collectDmReminders, releaseDmReminders } from '@/features/dm-reminders/server/collect';

// The bot polls this for reminder DMs that are due: task reminders, calendar
// events and the overdue digest. Each one is recorded as sent when handed
// over, so it never goes out twice.
export async function GET(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ reminders: await collectDmReminders() });
}

// DMs the bot couldn't send for a passing reason, handed back so the next
// poll tries them again while they're still fresh.
export async function POST(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { releases?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body' }, { status: 400 });
  }

  const releases = (Array.isArray(body.releases) ? body.releases : [])
    .filter(
      (r): r is { userId: number; keys: unknown[] } =>
        Number.isSafeInteger(r?.userId) && Array.isArray(r?.keys),
    )
    .map((r) => ({ userId: r.userId, keys: r.keys.filter((k): k is string => typeof k === 'string') }));
  releaseDmReminders(releases);

  return NextResponse.json({ released: releases.length });
}
