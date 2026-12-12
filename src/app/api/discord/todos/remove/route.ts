import { NextRequest, NextResponse } from 'next/server';
import { removeTodo } from '@/lib/discord-todos';
import { positiveInt, readLinkedRequest } from '../request';

// /tdr: deletes the open task with this number without counting it as done.
export async function POST(request: NextRequest) {
  const req = await readLinkedRequest(request);
  if (req instanceof NextResponse) return req;

  const number = positiveInt(req.body.number);
  if (number == null) return NextResponse.json({ error: 'number must be a whole number of at least 1' }, { status: 400 });

  const removed = await removeTodo(req.userId, number);
  if (!removed) return NextResponse.json({ error: 'no_task' }, { status: 404 });
  return NextResponse.json(removed);
}
