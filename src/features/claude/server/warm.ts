// Keeps a started Claude process waiting for each person with Claude on, one
// for /tda and one for /claude, so their next command skips the start-up.

import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { users } from '@/db/schema';
import { getLinksForUser } from '@/lib/discord-link';
import type { McpCaller } from '@/lib/mcp-tokens';
import { SERVER_TIMEZONE } from '@/lib/timezone';
import { chatSetup } from './chat';
import { tdaSetup } from './read-task';
import { forgetWarm, warmUp } from './runner';
import { getClaudeAccess, listClaudeUsers } from './settings';

/** The caller /claude runs as: the person, in their Discord link's timezone. */
export async function discordCaller(userId: number, timeZone: string | null): Promise<McpCaller> {
  const [user] = await db.select({ username: users.username }).from(users).where(eq(users.id, userId)).limit(1);
  return { tokenId: null, userId, username: user?.username ?? 'them', timeZone: timeZone || SERVER_TIMEZONE };
}

/** Starts (or restarts, after a settings change) a person's waiting processes. */
export async function warmClaude(userId: number): Promise<void> {
  const access = await getClaudeAccess(userId);
  if (!access) {
    forgetWarm(userId);
    return;
  }
  warmUp(tdaSetup(userId, access));
  // /claude is only reachable from Discord, so it needs a link for its timezone.
  const [link] = await getLinksForUser(userId);
  if (link) warmUp(chatSetup(access, await discordCaller(userId, link.timeZone)));
}

export async function warmEveryone(): Promise<void> {
  for (const userId of await listClaudeUsers()) await warmClaude(userId);
}
