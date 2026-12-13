import { NextRequest, NextResponse } from 'next/server';
import { readAttachments } from '@/features/claude/server/attachments';
import { askClaude } from '@/features/claude/server/chat';
import {
  conversationOfMessage,
  getConversation,
  recordAnswer,
  routeFollowUp,
  sessionKept,
} from '@/features/claude/server/conversations';
import { getClaudeAccess, getClaudeSettings } from '@/features/claude/server/settings';
import { discordCaller } from '@/features/claude/server/warm';
import { positiveInt, readLinkedRequest } from '../todos/request';

// /claude and a typed `cl`: a question or request, with any images or PDFs,
// answered by Claude with trackurtime's tools on the person's own Claude plan.
//
// A follow-up names what it answers: `replyTo`, the Discord message a typed
// reply points at, or `conversationId`, from /claude's Reply button. It
// continues that conversation when it's the person's, recent, and not a
// private one going public; otherwise it starts a new one, and `fresh` says
// why when that's worth a note. `plainReply` (a reply without `cl`) is
// ignored instead, with 204, when it doesn't answer one of their conversations.
//
// 409 when Claude isn't on for them, so the bot can say how to set it up;
// 422 when the run failed, with why.
export async function POST(request: NextRequest) {
  const req = await readLinkedRequest(request);
  if (req instanceof NextResponse) return req;

  const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
  const files = readAttachments(req.body.files);
  if (!files.ok) return NextResponse.json({ error: files.error }, { status: 400 });
  if (!text && files.files.length === 0) return NextResponse.json({ error: 'text is required' }, { status: 400 });

  // A typed `cl` in the home channel is answered there, for everyone to read.
  const isPublic = req.body.public === true;
  const replyTo = typeof req.body.replyTo === 'string' ? req.body.replyTo : null;
  const conversationId = positiveInt(req.body.conversationId);
  const asked = replyTo ? await conversationOfMessage(replyTo) : conversationId ? await getConversation(conversationId) : null;
  let followUp = routeFollowUp(asked, { userId: req.userId, isPublic }, { plainReply: req.body.plainReply === true });
  if (followUp.kind === 'ignore') return new NextResponse(null, { status: 204 });
  if (followUp.kind === 'continue' && !sessionKept(req.userId, followUp.conversation.sessionId)) followUp = { kind: 'fresh', reason: 'gone' };

  const access = await getClaudeAccess(req.userId);
  if (!access) {
    const settings = await getClaudeSettings(req.userId);
    return NextResponse.json({ error: 'claude_off', reason: settings.tokenSet || settings.signedIn ? 'off' : 'no_token' }, { status: 409 });
  }

  const continued = followUp.kind === 'continue' ? followUp.conversation : null;
  const result = await askClaude(access, await discordCaller(req.userId, req.timeZone), {
    text,
    isPublic,
    files: files.files,
    resume: continued?.sessionId,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: 'claude_failed', kind: result.failure.kind, reason: result.failure.reason, timing: result.timing },
      { status: 422 },
    );
  }
  const id = result.sessionId ? await recordAnswer(req.userId, result.sessionId, isPublic, continued) : null;
  return NextResponse.json({
    answer: result.answer,
    conversationId: id,
    fresh: followUp.kind === 'fresh' ? followUp.reason : null,
    timing: result.timing,
  });
}
