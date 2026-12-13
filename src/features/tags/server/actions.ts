'use server';

import { db } from '@/db';
import { tags, events, taskTags, tasks } from '@/db/schema';
import { eq, and, inArray, isNull, isNotNull } from 'drizzle-orm';
import { requireAuth } from '@/lib/auth';
import { revalidatePath } from 'next/cache';
import type { TagScope } from '@/lib/tags';
import { track } from '@/lib/usage';
import { revalidateTagPages } from './revalidate';
import {
  assertTagNesting,
  createTagForUser,
  deleteTagForUser,
  renumberTags,
  updateTagForUser,
  type TagSnapshot,
} from './mutations';

export async function addTagAction(
  name: string,
  color: string,
  scope: TagScope = 'both',
  parentId: number | null = null
) {
  const session = await requireAuth();
  track(session.userId, 'tag.create');
  await createTagForUser(session.userId, name, color, scope, parentId);
  revalidatePath('/settings');
}

export async function updateTagAction(
  id: number,
  name: string,
  color: string,
  scope?: TagScope,
  parentId?: number | null
) {
  const session = await requireAuth();
  track(session.userId, 'tag.edit');
  // scope is omitted rather than defaulted: a caller that doesn't know about it
  // shouldn't silently widen one back to 'both'.
  await updateTagForUser(session.userId, id, { name, color, scope, parentId });
  revalidateTagPages();
}

/** Returns what the tag was attached to, so Undo can put it back. */
export async function deleteTagAction(id: number): Promise<TagSnapshot> {
  const session = await requireAuth();
  track(session.userId, 'tag.delete');
  const snapshot = await deleteTagForUser(session.userId, id);
  revalidateTagPages();
  return snapshot;
}

const RESTORE_CHUNK = 500;

/**
 * Recreates a deleted tag under its old id and reattaches it. Events retagged
 * since the delete keep their new tag.
 */
export async function restoreTagAction(snapshot: TagSnapshot): Promise<{ error?: string }> {
  const session = await requireAuth();
  track(session.userId, 'undo.tag');
  const { tag } = snapshot;

  const [clash] = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.userId, session.userId), eq(tags.name, tag.name)));
  if (clash) return { error: `A tag called “${tag.name}” exists again` };

  // The old parent may have been deleted or nested since.
  let { parentId } = tag;
  if (parentId != null) {
    const [parent] = await db
      .select({ parentId: tags.parentId })
      .from(tags)
      .where(and(eq(tags.id, parentId), eq(tags.userId, session.userId)));
    if (!parent || parent.parentId != null) parentId = null;
  }

  await db
    .insert(tags)
    .values({ ...tag, parentId, userId: session.userId })
    .onConflictDoNothing();

  // Reclaim subtags that are still top-level and haven't gained subtags of their own.
  const childIds = snapshot.childIds ?? [];
  if (childIds.length) {
    const parentsNow = await db
      .select({ parentId: tags.parentId })
      .from(tags)
      .where(and(eq(tags.userId, session.userId), isNotNull(tags.parentId)));
    const hasChildren = new Set(parentsNow.map((t) => t.parentId));
    const reclaim = childIds.filter((id) => !hasChildren.has(id));
    if (reclaim.length) {
      await db
        .update(tags)
        .set({ parentId: tag.id })
        .where(
          and(eq(tags.userId, session.userId), isNull(tags.parentId), inArray(tags.id, reclaim)),
        );
    }
  }
  await renumberTags(session.userId);

  for (let i = 0; i < snapshot.eventIds.length; i += RESTORE_CHUNK) {
    await db
      .update(events)
      .set({ tag: tag.name })
      .where(
        and(
          eq(events.userId, session.userId),
          isNull(events.tag),
          inArray(events.id, snapshot.eventIds.slice(i, i + RESTORE_CHUNK)),
        ),
      );
  }

  // Only tasks that still exist and are still this user's.
  const live = snapshot.taskIds.length
    ? await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.userId, session.userId), inArray(tasks.id, snapshot.taskIds)))
    : [];
  if (live.length) {
    await db
      .insert(taskTags)
      .values(live.map((t) => ({ taskId: t.id, tagId: tag.id })))
      .onConflictDoNothing();
  }

  revalidatePath('/settings');
  revalidatePath('/calendar', 'layout');
  revalidatePath('/tasks', 'layout');
  return {};
}

export async function archiveTagAction(id: number) {
  const session = await requireAuth();
  track(session.userId, 'tag.archive');

  await db
    .update(tags)
    .set({ isArchived: 1 })
    .where(and(eq(tags.id, id), eq(tags.userId, session.userId)));

  revalidatePath('/settings');
}

export async function unarchiveTagAction(id: number) {
  const session = await requireAuth();
  track(session.userId, 'tag.archive');

  await db
    .update(tags)
    .set({ isArchived: 0 })
    .where(and(eq(tags.id, id), eq(tags.userId, session.userId)));

  revalidatePath('/settings');
}

/**
 * Saves the settings list after a drag: every active tag in display order,
 * each with its parent. Returns rather than throws so the message survives a
 * production build.
 */
export async function arrangeTagsAction(
  layout: { id: number; parentId: number | null }[],
): Promise<{ error?: string }> {
  const session = await requireAuth();
  track(session.userId, 'tag.reorder');

  try {
    await assertTagNesting(session.userId, new Map(layout.map((t) => [t.id, t.parentId])));
  } catch (e) {
    return { error: (e as Error).message };
  }

  for (let index = 0; index < layout.length; index++) {
    await db
      .update(tags)
      .set({ orderIndex: index + 1, parentId: layout[index].parentId })
      .where(and(eq(tags.id, layout[index].id), eq(tags.userId, session.userId)));
  }
  await renumberTags(session.userId);

  revalidatePath('/settings');
  revalidatePath('/stats', 'layout');
  return {};
}
