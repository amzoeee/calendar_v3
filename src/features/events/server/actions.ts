'use server';

import { db } from '@/db';
import { tags, events, discordStages } from '@/db/schema';
import { eq, and, inArray } from 'drizzle-orm';
import { requireAuth } from '@/lib/auth';
import { revalidatePath } from 'next/cache';
import { deleteRecurringSeries, updateRecurringSeries } from '@/lib/recurring';
import { wallClockToDbString, dbStringToWallClock, addHoursToDbString } from '@/lib/timezone';
import { replaceInTitle, retitleKeepingBrackets } from '@/lib/titleParts';
import { track } from '@/lib/usage';
import { dropStagesIfNothingPending, type StageRow } from '@/lib/discord-markers';
import { deleteEventsForUser, insertEventForUser, updateEventForUser, type EventRow } from './mutations';

export async function addEventAction(data: {
  title: string;
  description: string;
  tag: string;
  startDatetime: string;
  endDatetime: string;
  timeZone: string;
}) {
  const session = await requireAuth();
  track(session.userId, 'event.create');

  const title = data.title.trim() || '(no name)';
  const description = data.description || '';
  const tag = data.tag || null;

  const startStr = wallClockToDbString(data.startDatetime, data.timeZone);
  let endStr = wallClockToDbString(data.endDatetime, data.timeZone);

  if (endStr <= startStr) {
    endStr = addHoursToDbString(startStr, 1); // default 1 hour
  }

  await insertEventForUser(session.userId, {
    startDatetime: startStr,
    endDatetime: endStr,
    title,
    description,
    tag,
  });

  revalidatePath('/calendar', 'layout');
}

// The form only has a wall clock, which names two times in the hour that
// repeats when clocks go back. An untouched time keeps the one it had.
function editedTime(typed: string, timeZone: string, stored: string | undefined): string {
  if (stored && dbStringToWallClock(stored, timeZone).slice(0, 16) === typed.replace('T', ' ')) return stored;
  return wallClockToDbString(typed, timeZone);
}

export async function updateEventAction(
  id: number,
  data: {
    title: string;
    description: string;
    tag: string;
    startDatetime: string;
    endDatetime: string;
    timeZone: string;
  }
) {
  const session = await requireAuth();
  track(session.userId, 'event.edit');

  const title = data.title.trim() || '(no name)';
  const description = data.description || '';
  const tag = data.tag || null;

  const [stored] = await db
    .select({ start: events.startDatetime, end: events.endDatetime })
    .from(events)
    .where(and(eq(events.id, id), eq(events.userId, session.userId)))
    .limit(1);
  const startStr = editedTime(data.startDatetime, data.timeZone, stored?.start);
  let endStr = editedTime(data.endDatetime, data.timeZone, stored?.end);

  if (endStr <= startStr) {
    endStr = addHoursToDbString(startStr, 1);
  }

  await updateEventForUser(session.userId, id, {
    title,
    description,
    tag,
    startDatetime: startStr,
    endDatetime: endStr,
  });

  revalidatePath('/calendar', 'layout');
}

export interface DeletedEvents {
  rows: EventRow[];
  stages: StageRow[];
}

/** Returns the deleted row and any marker it took with it, so Undo can put them back. */
export async function deleteEventAction(id: number): Promise<DeletedEvents> {
  const session = await requireAuth();
  track(session.userId, 'event.delete');

  const rows = await deleteEventsForUser(session.userId, [id]);
  const stages = rows.some((r) => r.isPending) ? await dropStagesIfNothingPending(session.userId) : [];

  revalidatePath('/calendar', 'layout');
  return { rows, stages };
}

/** Puts back events and markers removed by a delete, under their original ids. */
export async function reinsertEventsAction({ rows, stages }: DeletedEvents) {
  const session = await requireAuth();
  track(session.userId, 'undo.event');
  if (rows.length === 0) return;

  db.transaction((tx) => {
    tx.insert(events)
      .values(rows.map((r) => ({ ...r, userId: session.userId })))
      .onConflictDoNothing()
      .run();
    if (stages.length) {
      tx.insert(discordStages)
        .values(stages.map((s) => ({ ...s, userId: session.userId })))
        .onConflictDoNothing()
        .run();
    }
  });

  revalidatePath('/calendar', 'layout');
}

export async function copyEventAction(id: number) {
  const session = await requireAuth();
  track(session.userId, 'event.copy');

  const [event] = await db
    .select()
    .from(events)
    .where(and(eq(events.id, id), eq(events.userId, session.userId)))
    .limit(1);

  if (event) {
    await db.insert(events).values({
      startDatetime: event.startDatetime,
      endDatetime: event.endDatetime,
      title: event.title,
      description: event.description,
      tag: event.tag,
      userId: session.userId,
      isPending: 0,
    });
  }

  revalidatePath('/calendar', 'layout');
}

/** Returns the deleted rows, so Undo can put them back. Staged events are never recurring. */
export async function deleteRecurringSeriesAction(recurrenceId: string): Promise<DeletedEvents> {
  const session = await requireAuth();
  track(session.userId, 'event.series_delete');
  const rows = await deleteRecurringSeries(recurrenceId, session.userId);
  revalidatePath('/calendar', 'layout');
  return { rows, stages: [] };
}

export async function updateRecurringSeriesAction(
  recurrenceId: string,
  data: { title: string; description: string; tag: string }
) {
  const session = await requireAuth();
  track(session.userId, 'event.series_edit');
  await updateRecurringSeries(recurrenceId, session.userId, data.title, data.description, data.tag);
  revalidatePath('/calendar', 'layout');
}

export interface BulkEditInput {
  renameIds: number[];
  // Null replaces each whole title; otherwise only this text inside it.
  renameFrom: string | null;
  // Same-name events. Their whole title (bar any [context]) is replaced when
  // `renameFrom` isn't found in it, since parsing can strip text
  // ("SLEEP!! :D yippee").
  exactIds: number[];
  renameMode: 'word' | 'substring';
  renameTo: string | null;
  retagIds: number[];
  // Undefined keeps each event's tag; null clears it.
  tag?: string | null;
}

const BULK_CHUNK = 500;

export interface EventSnapshot {
  id: number;
  title: string;
  tag: string | null;
}

/**
 * Renames and/or retags many events at once, from the lifetime view. Returns
 * the previous title and tag of every event it changed, for Undo.
 */
export async function bulkEditEventsAction(input: BulkEditInput) {
  const session = await requireAuth();
  track(session.userId, 'lifetime.bulk_edit');
  const renameTo = input.renameTo?.trim() || null;
  const retag = input.tag !== undefined;
  let renamed = 0;
  let retagged = 0;
  const previous: EventSnapshot[] = [];

  if (input.tag) {
    const [owned] = await db
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.userId, session.userId), eq(tags.name, input.tag)));
    if (!owned) return { error: 'That tag no longer exists.' };
  }

  const renameSet = new Set(renameTo ? input.renameIds : []);
  const exactSet = new Set(input.exactIds);
  const retagSet = new Set(retag ? input.retagIds : []);
  const ids = [...new Set([...renameSet, ...retagSet])];

  db.transaction((tx) => {
    for (let i = 0; i < ids.length; i += BULK_CHUNK) {
      const rows = tx
        .select({ id: events.id, title: events.title, tag: events.tag })
        .from(events)
        .where(
          and(
            eq(events.userId, session.userId),
            eq(events.isPending, 0),
            inArray(events.id, ids.slice(i, i + BULK_CHUNK)),
          ),
        )
        .all();
      for (const row of rows) {
        let title = row.title;
        if (renameTo && renameSet.has(row.id)) {
          title = input.renameFrom
            ? replaceInTitle(row.title, input.renameFrom, renameTo, input.renameMode)
            : renameTo;
          if (title === row.title && exactSet.has(row.id)) title = retitleKeepingBrackets(row.title, renameTo);
        }
        const tag = retag && retagSet.has(row.id) ? (input.tag ?? null) : row.tag;
        if (title === row.title && tag === row.tag) continue;
        tx.update(events).set({ title, tag }).where(eq(events.id, row.id)).run();
        if (title !== row.title) renamed++;
        if (tag !== row.tag) retagged++;
        previous.push(row);
      }
    }
  });

  revalidatePath('/calendar', 'layout');
  revalidatePath('/stats', 'layout');
  return { renamed, retagged, previous };
}

/** Puts back titles and tags captured by bulkEditEventsAction. */
export async function restoreEventsAction(snapshots: EventSnapshot[]) {
  const session = await requireAuth();
  db.transaction((tx) => {
    for (const s of snapshots) {
      tx.update(events)
        .set({ title: s.title, tag: s.tag })
        .where(and(eq(events.id, s.id), eq(events.userId, session.userId)))
        .run();
    }
  });
  revalidatePath('/calendar', 'layout');
  revalidatePath('/stats', 'layout');
}
