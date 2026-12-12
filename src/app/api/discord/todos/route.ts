import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedBotRequest, resolveLinkedUser } from '@/lib/discord-link';
import { addTodo, getTodoPin, listTodos } from '@/lib/discord-todos';
import { SERVER_TIMEZONE } from '@/lib/timezone';
import { readTaskLine } from '@/features/claude/server/read-task';
import { readLinkedRequest } from './request';

// /tdl, the autocomplete under /tdc and /tdr, and /todo-pin's first post.
export async function GET(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const discordUserId = new URL(request.url).searchParams.get('discordUserId');
  if (!discordUserId) {
    return NextResponse.json({ error: 'discordUserId is required' }, { status: 400 });
  }

  const link = await resolveLinkedUser(discordUserId);
  if (!link) return NextResponse.json({ error: 'not_linked' }, { status: 403 });

  return NextResponse.json({
    tasks: await listTodos(link.userId, link.timeZone || SERVER_TIMEZONE),
    pin: await getTodoPin(discordUserId),
  });
}

// /tda: one line of text, read for its date, repeat, board, tags and priority,
// by Claude when the person has it on and by the fixed rules otherwise.
// `fallback` says why Claude's reading wasn't used, when it was meant to be.
export async function POST(request: NextRequest) {
  const req = await readLinkedRequest(request);
  if (req instanceof NextResponse) return req;

  const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
  if (!text) return NextResponse.json({ error: 'text is required' }, { status: 400 });

  const reading = await readTaskLine(req.userId, req.timeZone, text);
  const fallback = reading.fallback ? { kind: reading.fallback.kind, reason: reading.fallback.reason } : null;
  const result = await addTodo(req.userId, req.timeZone, text, reading.parsed);
  if (!result.ok) return NextResponse.json({ ...result, fallback }, { status: 422 });
  return NextResponse.json({ ...result.added, readBy: reading.readBy, fallback });
}
