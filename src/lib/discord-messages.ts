import { db } from '../db';
import { discordLinks, discordMessages } from '../db/schema';
import { and, asc, desc, eq, gt, inArray, isNull, lt } from 'drizzle-orm';

export const MESSAGES_PER_HOUR = 5;
// Discord's limit is 2000, and the bot puts an @mention (up to 23 characters) in front.
export const MAX_MESSAGE_LENGTH = 1900;
const HOUR_MS = 60 * 60 * 1000;

export interface QueuedMessage {
  id: number;
  discordUserId: string;
  text: string;
}

export type QueueResult =
  | { queued: true; discordUsername: string | null; sentThisHour: number }
  | { queued: false; reason: 'not_linked' }
  // When the oldest message in the window ages out and the next one can go.
  | { queued: false; reason: 'rate_limited'; retryAt: string };

// A message the bot hasn't delivered within the hour is stale, and delivered
// ones only matter to the cap for that long, so both go at an hour old.
function sweepOldMessages(now: Date): void {
  const cutoff = new Date(now.getTime() - HOUR_MS).toISOString();
  db.delete(discordMessages).where(lt(discordMessages.createdAt, cutoff)).run();
}

/**
 * Queues `text` for the bot to DM to the user's linked Discord account, unless
 * they've had MESSAGES_PER_HOUR in the last hour. With several accounts
 * linked, the most recently linked one gets it.
 */
export function queueDiscordMessage(userId: number, text: string, now = new Date()): QueueResult {
  sweepOldMessages(now);
  // One transaction, so two calls at once can't both squeeze under the cap.
  return db.transaction((tx) => {
    const [link] = tx
      .select({ discordUserId: discordLinks.discordUserId, discordUsername: discordLinks.discordUsername })
      .from(discordLinks)
      .where(eq(discordLinks.userId, userId))
      .orderBy(desc(discordLinks.id))
      .limit(1)
      .all();
    if (!link) return { queued: false, reason: 'not_linked' };

    const windowStart = new Date(now.getTime() - HOUR_MS).toISOString();
    const recent = tx
      .select({ createdAt: discordMessages.createdAt })
      .from(discordMessages)
      .where(and(eq(discordMessages.userId, userId), gt(discordMessages.createdAt, windowStart)))
      .orderBy(asc(discordMessages.createdAt))
      .all();
    if (recent.length >= MESSAGES_PER_HOUR) {
      const oldest = recent[recent.length - MESSAGES_PER_HOUR].createdAt;
      return {
        queued: false,
        reason: 'rate_limited',
        retryAt: new Date(new Date(oldest).getTime() + HOUR_MS).toISOString(),
      };
    }

    tx.insert(discordMessages)
      .values({ userId, discordUserId: link.discordUserId, text, createdAt: now.toISOString() })
      .run();
    return { queued: true, discordUsername: link.discordUsername, sentThisHour: recent.length + 1 };
  });
}

/** Messages the bot still owes, oldest first. */
export function listUndeliveredMessages(now = new Date()): QueuedMessage[] {
  sweepOldMessages(now);
  return db
    .select({ id: discordMessages.id, discordUserId: discordMessages.discordUserId, text: discordMessages.text })
    .from(discordMessages)
    .where(isNull(discordMessages.deliveredAt))
    .orderBy(asc(discordMessages.id))
    .all();
}

/** Called once the bot has actually sent them. */
export function markMessagesDelivered(ids: number[], now = new Date()): void {
  if (ids.length === 0) return;
  db.update(discordMessages)
    .set({ deliveredAt: now.toISOString() })
    .where(and(inArray(discordMessages.id, ids), isNull(discordMessages.deliveredAt)))
    .run();
}
