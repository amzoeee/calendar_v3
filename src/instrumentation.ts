import type { Instrumentation } from 'next';

// Runs once per server process on startup. The dynamic imports keep
// better-sqlite3 and node:fs out of any non-Node bundle (middleware runs on
// the edge runtime, where neither exists).
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  // Before anything can serve a request, since a database with no schema
  // fails every one of them.
  const { applyMigrations } = await import('@/db/migrate');
  applyMigrations();

  const { startBackupScheduler } = await import('@/lib/backup');
  startBackupScheduler();

  // Started Claude processes for everyone with Claude on, so their first
  // /tda or /claude doesn't wait for one to start.
  const { warmEveryone } = await import('@/features/claude/server/warm');
  warmEveryone().catch((error) => console.error('[claude] warm-up at startup failed:', error));

  // Conversations a reply can no longer continue, and their files.
  const { startConversationSweeper } = await import('@/features/claude/server/conversations');
  startConversationSweeper();
}

// Uncaught errors from pages, route handlers and server actions, for the
// admin page's error log.
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  const { describeError, recordError } = await import('@/lib/error-log');
  const { decodeSession, SESSION_COOKIE } = await import('@/lib/auth');
  const { message, stack } = describeError(error);
  const session = sessionCookie(request.headers.cookie, SESSION_COOKIE);
  // The query string can carry ids and dates, so only the path is kept.
  const path = request.path.split('?')[0];
  recordError({
    source: 'app',
    location: `${request.method} ${path} (${context.routeType})`,
    message,
    stack,
    userId: session ? decodeSession(session)?.userId : null,
  });
};

function sessionCookie(header: string | string[] | undefined, name: string): string | null {
  const raw = Array.isArray(header) ? header.join('; ') : header;
  const match = raw?.split(/;\s*/).find((part) => part.startsWith(`${name}=`));
  if (!match) return null;
  try {
    return decodeURIComponent(match.slice(name.length + 1));
  } catch {
    return null;
  }
}
