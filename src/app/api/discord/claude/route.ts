import { NextRequest, NextResponse } from 'next/server';
import { askClaude } from '@/features/claude/server/chat';
import { getClaudeAccess, getClaudeSettings } from '@/features/claude/server/settings';
import { discordCaller } from '@/features/claude/server/warm';
import { readLinkedRequest } from '../todos/request';

// /claude and a typed `cl`: a question or request, answered by Claude with trackurtime's tools
// on the person's own Claude plan. 409 when Claude isn't on for them, so the
// bot can say how to set it up; 422 when the run failed, with why.
export async function POST(request: NextRequest) {
  const req = await readLinkedRequest(request);
  if (req instanceof NextResponse) return req;

  const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
  if (!text) return NextResponse.json({ error: 'text is required' }, { status: 400 });

  const access = await getClaudeAccess(req.userId);
  if (!access) {
    const settings = await getClaudeSettings(req.userId);
    return NextResponse.json({ error: 'claude_off', reason: settings.tokenSet ? 'off' : 'no_token' }, { status: 409 });
  }

  // A typed `cl` is answered in the home channel, for everyone there to read.
  const isPublic = req.body.public === true;
  const result = await askClaude(access, await discordCaller(req.userId, req.timeZone), text, isPublic);
  if (!result.ok) {
    return NextResponse.json(
      { error: 'claude_failed', kind: result.failure.kind, reason: result.failure.reason, timing: result.timing },
      { status: 422 },
    );
  }
  return NextResponse.json({ answer: result.answer, timing: result.timing });
}
