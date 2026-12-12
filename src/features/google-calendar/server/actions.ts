'use server';

import { revalidatePath } from 'next/cache';
import { requireAuth } from '@/lib/auth';
import { track } from '@/lib/usage';
import { disconnectGoogleCalendar } from './connection';

export async function disconnectGoogleCalendarAction() {
  const session = await requireAuth();
  track(session.userId, 'google.disconnect');
  const result = await disconnectGoogleCalendar(session.userId);
  revalidatePath('/settings');
  return result;
}
