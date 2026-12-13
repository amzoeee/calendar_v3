// Claude Duet (Anthropic's always-on agent) has no API of its own, so it
// reaches trackurtime the other way round: the person adds this MCP server as
// a claude.ai connector and gives Duet a standing instruction. Tasks Duet
// adds land the way they chose: on the default board, tagged #duet, private.

import { and, eq, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { tags } from '@/db/schema';

export const DUET_TAG = 'duet';
const DUET_TAG_COLOR = '#d97757';

export function duetInstructions(username: string): string {
  return (
    `If you are Claude Duet, or another assistant working for ${username} while they may not be in the chat: ` +
    'add a task you started with them but didn\'t finish with add_task and from_duet true (it goes on their default board, ' +
    `tagged #${DUET_TAG}, private; adding the same title again returns the open task instead of a second one). ` +
    'When it\'s done, close it with complete_task, by its title or number. ' +
    `When you reach out to ${username} on your own (a brief, a check-in, a reminder), also send it with message_me_on_discord. ` +
    'Every tool result and error says what happened and what to do next, so you can act on it without asking them.'
  );
}

/**
 * The person's duet tag, made usable for tasks: created when missing, and
 * unarchived or widened to tasks when they had one that tasks can't use.
 * Returns its stored spelling.
 */
export async function ensureDuetTag(userId: number): Promise<string> {
  const [found] = await db
    .select({ id: tags.id, name: tags.name, scope: tags.scope, isArchived: tags.isArchived })
    .from(tags)
    .where(and(eq(tags.userId, userId), sql`lower(${tags.name}) = ${DUET_TAG}`))
    .limit(1);

  if (found) {
    if (found.scope === 'event' || found.isArchived) {
      await db
        .update(tags)
        .set({ scope: found.scope === 'event' ? 'both' : found.scope, isArchived: 0 })
        .where(eq(tags.id, found.id));
      revalidatePath('/settings');
    }
    return found.name;
  }

  const [{ maxOrder }] = await db
    .select({ maxOrder: sql<number | null>`max(${tags.orderIndex})` })
    .from(tags)
    .where(eq(tags.userId, userId));
  await db
    .insert(tags)
    .values({ userId, name: DUET_TAG, color: DUET_TAG_COLOR, scope: 'task', orderIndex: (maxOrder ?? 0) + 1 })
    .onConflictDoNothing();
  revalidatePath('/settings');
  return DUET_TAG;
}
