import { and, eq, isNull } from 'drizzle-orm';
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
