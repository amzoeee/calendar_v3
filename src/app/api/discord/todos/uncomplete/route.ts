import { NextRequest, NextResponse } from 'next/server';
import { uncompleteTodo } from '@/lib/discord-todos';
import { readLinkedRequest } from '../request';

// /tdu: reopens a task ticked off today, by its letter, or the latest one
// when no letter is given. 404 with why when there's nothing to reopen.
export async function POST(request: NextRequest) {
  const req = await readLinkedRequest(request);
  if (req instanceof NextResponse) return req;

  const raw = req.body.letter;
  if (raw != null && (typeof raw !== 'string' || !/^[a-z]{1,2}$/i.test(raw))) {
    return NextResponse.json({ error: 'letter must be one or two letters, like a' }, { status: 400 });
  }
  const result = await uncompleteTodo(req.userId, req.timeZone, raw ?? null);
  if (!result.ok) return NextResponse.json(result, { status: 404 });
  return NextResponse.json({ title: result.title, number: result.number });
}
