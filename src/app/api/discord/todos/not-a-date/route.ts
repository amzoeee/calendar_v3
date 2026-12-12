import { NextRequest, NextResponse } from 'next/server';
import { notADate } from '@/lib/discord-todos';
import { positiveInt, readLinkedRequest } from '../request';

// The "not a date" button under a /tda reply.
export async function POST(request: NextRequest) {
  const req = await readLinkedRequest(request);
  if (req instanceof NextResponse) return req;

  const taskId = positiveInt(req.body.taskId);
  if (taskId == null) return NextResponse.json({ error: 'taskId is required' }, { status: 400 });

  const result = await notADate(req.userId, req.timeZone, taskId);
  if (!result.ok) return NextResponse.json(result, { status: result.error === 'not_found' ? 404 : 409 });
  return NextResponse.json(result);
}
