import { lt, sql } from 'drizzle-orm';
import { db } from '@/db';
import { errorLogs } from '@/db/schema';

export type ErrorSource = 'app' | 'bot';

const MAX_MESSAGE = 2000;
const MAX_STACK = 8000;
const KEEP_DAYS = 90;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

export function describeError(error: unknown): { message: string; stack: string | null } {
  if (error instanceof Error) {
    return { message: clip(error.message || error.name, MAX_MESSAGE), stack: error.stack ? clip(error.stack, MAX_STACK) : null };
  }
  return { message: clip(typeof error === 'string' ? error : JSON.stringify(error) ?? String(error), MAX_MESSAGE), stack: null };
}

// Never throws: failing to log an error must not cause another one.
export function recordError(entry: {
  source: ErrorSource;
  location?: string | null;
  message: string;
  stack?: string | null;
  userId?: number | null;
}): void {
  try {
    db.insert(errorLogs)
      .values({
        source: entry.source,
        location: entry.location ? clip(entry.location, 200) : null,
        message: clip(entry.message, MAX_MESSAGE),
        stack: entry.stack ? clip(entry.stack, MAX_STACK) : null,
        userId: entry.userId ?? null,
      })
      .run();
    db.delete(errorLogs).where(lt(errorLogs.createdAt, sql`datetime('now', ${`-${KEEP_DAYS} days`})`)).run();
  } catch (error) {
    console.error('[error-log] could not record an error:', error);
  }
}
