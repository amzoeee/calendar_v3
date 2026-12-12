import { NextRequest, NextResponse } from 'next/server';
import { getTodoPin, setTodoPin } from '@/lib/discord-todos';
import { readLinkedRequest } from '../request';

// /todo-pin: where the bot posted and pinned someone's list, or a null
// channel to turn it off. Returns where it was before, for the bot to clean up.
export async function POST(request: NextRequest) {
  const req = await readLinkedRequest(request);
  if (req instanceof NextResponse) return req;

  const { channelId, messageId } = req.body;
  if (channelId !== null && (typeof channelId !== 'string' || !channelId)) {
    return NextResponse.json({ error: 'channelId must be a string or null' }, { status: 400 });
  }
  if (channelId && (typeof messageId !== 'string' || !messageId)) {
    return NextResponse.json({ error: 'messageId is required with a channel' }, { status: 400 });
  }

  const previous = await getTodoPin(req.discordUserId);
  await setTodoPin(
    req.discordUserId,
    channelId ? { channelId, messageId: messageId as string, private: req.body.private === true } : null,
    req.timeZone,
  );
  return NextResponse.json({ previous });
}
