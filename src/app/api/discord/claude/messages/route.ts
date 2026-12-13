import { NextRequest, NextResponse } from 'next/server';
import { noteAnswerMessages } from '@/features/claude/server/conversations';
import { positiveInt, readLinkedRequest } from '../../todos/request';

// The Discord messages a typed `cl` answer was posted in, so a reply to any
// of them continues the conversation. 404 when it isn't the person's.
export async function POST(request: NextRequest) {
  const req = await readLinkedRequest(request);
  if (req instanceof NextResponse) return req;

  const conversationId = positiveInt(req.body.conversationId);
  const messageIds = req.body.messageIds;
  if (!conversationId || !Array.isArray(messageIds) || !messageIds.every((id) => typeof id === 'string' && /^\d+$/.test(id))) {
    return NextResponse.json({ error: 'conversationId and messageIds are required' }, { status: 400 });
  }
  if (!(await noteAnswerMessages(req.userId, conversationId, messageIds))) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
