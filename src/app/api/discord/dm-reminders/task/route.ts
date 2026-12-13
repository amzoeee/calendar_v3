import { NextRequest, NextResponse } from 'next/server';
import { actOnReminder, type ReminderAction } from '@/features/dm-reminders/server/task-actions';
import { positiveInt, readLinkedRequest } from '../../todos/request';

const ACTIONS: ReminderAction[] = ['complete', 'snooze', 'tomorrow'];

// The Complete, Snooze 1h and Tomorrow 9am buttons under a task reminder DM.
export async function POST(request: NextRequest) {
  const req = await readLinkedRequest(request);
  if (req instanceof NextResponse) return req;

  const taskId = positiveInt(req.body.taskId);
  if (taskId == null) return NextResponse.json({ error: 'taskId must be a whole number of at least 1' }, { status: 400 });
  const action = req.body.action as ReminderAction;
  if (!ACTIONS.includes(action)) {
    return NextResponse.json({ error: `action must be one of ${ACTIONS.join(', ')}` }, { status: 400 });
  }

  const occurrence = typeof req.body.occurrence === 'string' ? req.body.occurrence : null;

  const result = await actOnReminder(req.userId, req.timeZone, taskId, action, occurrence);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === 'not_found' ? 404 : 409 });
  return NextResponse.json(result);
}
