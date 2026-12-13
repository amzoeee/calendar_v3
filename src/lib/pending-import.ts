import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { discordStages, events } from '@/db/schema';
import type { EventRow } from '@/features/events/server/mutations';
import { discardPendingForUser, mergePendingIntoNeighbours } from './discord-log';
import { markStagesApproved } from './discord-markers';

export interface ApprovedImport {
  ids: number[];
  absorbed: EventRow[];
  extended: { id: number; endDatetime: string }[];
  stageIds: number[];
}

/** Approves every pending event. Returns what changed, so Undo can put the import back in pending. */
export async function approvePendingImport(userId: number): Promise<ApprovedImport> {
  const pending = await db
    .select()
    .from(events)
    .where(and(eq(events.userId, userId), eq(events.isPending, 1)));
  const stages = await db
    .select({ id: discordStages.id })
    .from(discordStages)
    .where(and(eq(discordStages.userId, userId), isNull(discordStages.approvedAt)));

  const merged = await mergePendingIntoNeighbours(userId);

  await db
    .update(events)
    .set({ isPending: 0 })
    .where(and(eq(events.userId, userId), eq(events.isPending, 1)));

  // Releases the `---` for the bot to post in whichever channel staged this.
  await markStagesApproved(userId);

  const absorbed = new Set(merged.absorbed);
  return {
    ids: pending.filter((r) => !absorbed.has(r.id)).map((r) => r.id),
    absorbed: pending.filter((r) => absorbed.has(r.id)),
    extended: merged.extended,
    stageIds: stages.map((s) => s.id),
  };
}

const BULK_CHUNK = 500;

/**
 * Reverses approvePendingImport. A marker the bot has already posted is gone,
 * so only the events come back for those.
 */
export function unapprovePendingImport(userId: number, snapshot: ApprovedImport) {
  const mine = (ids: number[]) => and(eq(events.userId, userId), inArray(events.id, ids));

  db.transaction((tx) => {
    for (const { id, endDatetime } of snapshot.extended) {
      tx.update(events).set({ endDatetime }).where(mine([id])).run();
    }
    if (snapshot.absorbed.length) {
      tx.insert(events)
        .values(snapshot.absorbed.map((r) => ({ ...r, userId })))
        .onConflictDoNothing()
        .run();
    }
    const ids = [...snapshot.ids, ...snapshot.absorbed.map((r) => r.id)];
    for (let i = 0; i < ids.length; i += BULK_CHUNK) {
      tx.update(events).set({ isPending: 1 }).where(mine(ids.slice(i, i + BULK_CHUNK))).run();
    }
    if (snapshot.stageIds.length) {
      tx.update(discordStages)
        .set({ approvedAt: null })
        .where(and(eq(discordStages.userId, userId), inArray(discordStages.id, snapshot.stageIds)))
        .run();
    }
  });
}

export interface DiscardedImport {
  rows: EventRow[];
  stages: (typeof discordStages.$inferSelect)[];
}

/** Deletes every pending event. Returns the rows and markers, so Undo can put them back. */
export async function discardPendingImport(userId: number): Promise<DiscardedImport> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.userId, userId), eq(events.isPending, 1)));
  const stages = await db
    .select()
    .from(discordStages)
    .where(and(eq(discordStages.userId, userId), isNull(discordStages.approvedAt)));

  await discardPendingForUser(userId);
  return { rows, stages };
}
