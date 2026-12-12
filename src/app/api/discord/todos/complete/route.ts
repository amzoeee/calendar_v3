import { NextRequest, NextResponse } from 'next/server';
import { completeTodo } from '@/lib/discord-todos';
import { positiveInt, readLinkedRequest } from '../request';

// /tdc: completes the open task with this number, as ticking it on the web does.
export async function POST(request: NextRequest) {
  const req = await readLinkedRequest(request);
  if (req instanceof NextResponse) return req;

  const number = positiveInt(req.body.number);
  if (number == null) return NextResponse.json({ error: 'number must be a whole number of at least 1' }, { status: 400 });

  const done = await completeTodo(req.userId, req.timeZone, number);
  if (!done) return NextResponse.json({ error: 'no_task' }, { status: 404 });
  return NextResponse.json(done);
}
