import { NextRequest, NextResponse } from 'next/server';
import { setTodoPublic } from '@/lib/discord-todos';
import { positiveInt, readLinkedRequest } from '../request';

// /tdpublic and /tdprivate: whether the task with this number shows in the
// home channel's pinned list.
export async function POST(request: NextRequest) {
  const req = await readLinkedRequest(request);
  if (req instanceof NextResponse) return req;

  const number = positiveInt(req.body.number);
  if (number == null) return NextResponse.json({ error: 'number must be a whole number of at least 1' }, { status: 400 });
  if (typeof req.body.public !== 'boolean') return NextResponse.json({ error: 'public must be true or false' }, { status: 400 });

  const changed = await setTodoPublic(req.userId, number, req.body.public);
  if (!changed) return NextResponse.json({ error: 'no_task' }, { status: 404 });
  return NextResponse.json(changed);
}
