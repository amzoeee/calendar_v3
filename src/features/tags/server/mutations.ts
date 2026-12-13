import { db } from '@/db';
import { tags, events, taskTags } from '@/db/schema';
import { eq, and, sql } from 'drizzle-orm';
import { isTagScope, tagNestingError, tagTreeOrder, type TagScope } from '@/lib/tags';

// Session-free tag writes, shared by the server actions and the MCP tools.

export type TagRow = typeof tags.$inferSelect;

/** Rewrites orderIndex so each subtag sits right after its parent everywhere tags are listed. */
export async function renumberTags(userId: number) {
  const all = await db.select().from(tags).where(eq(tags.userId, userId));
  const ordered = tagTreeOrder(all);
  for (let i = 0; i < ordered.length; i++) {
    if (ordered[i].orderIndex === i + 1) continue;
    await db.update(tags).set({ orderIndex: i + 1 }).where(eq(tags.id, ordered[i].id));
  }
}

/** Throws if giving `changes` their new parents would nest more than one level. */
export async function assertTagNesting(userId: number, changes: Map<number, number | null>) {
  const all = await db.select().from(tags).where(eq(tags.userId, userId));
  const parents = new Map(all.map((t) => [t.id, t.parentId]));
  for (const [id, parentId] of changes) {
    if (!parents.has(id)) throw new Error('Tag not found');
    parents.set(id, parentId);
  }
  const names = new Map(all.map((t) => [t.id, t.name]));
  const error = tagNestingError(parents, (id) => names.get(id) ?? 'Tag');
  if (error) throw new Error(error);
}

export async function createTagForUser(
  userId: number,
  name: string,
  color: string,
  scope: TagScope = 'both',
  parentId: number | null = null,
): Promise<TagRow> {
  const trimmedName = name.trim();

  if (!trimmedName) throw new Error('Tag name is required');
  if (!isTagScope(scope)) throw new Error('Unknown tag scope');

  if (parentId != null) {
    const [parent] = await db
      .select()
      .from(tags)
      .where(and(eq(tags.id, parentId), eq(tags.userId, userId)))
      .limit(1);
    if (!parent || parent.isArchived) throw new Error('Parent tag not found');
    if (parent.parentId != null) {
      throw new Error(`“${parent.name}” is already a subtag, so it can’t have subtags`);
    }
  }

  const existing = await db
    .select()
    .from(tags)
    .where(and(eq(tags.name, trimmedName), eq(tags.userId, userId)))
    .limit(1);

  if (existing.length > 0) {
    throw new Error(`Tag '${trimmedName}' already exists`);
  }

  const maxResult = await db
    .select({ maxOrder: sql<number>`max(${tags.orderIndex})` })
    .from(tags)
    .where(eq(tags.userId, userId));

  const orderIndex = (maxResult[0]?.maxOrder || 0) + 1;

  const [row] = await db
    .insert(tags)
    .values({ name: trimmedName, color, orderIndex, scope, parentId, userId })
    .returning();
  // Last overall, so this moves it to the end of its parent's subtags.
  if (parentId != null) await renumberTags(userId);
  return row;
}

export interface TagChanges {
  name?: string;
  color?: string;
  scope?: TagScope;
  parentId?: number | null;
  archived?: boolean;
}

/** Fields left out are kept. Returns the tag as it was and as it is now. */
export async function updateTagForUser(
  userId: number,
  id: number,
  changes: TagChanges,
): Promise<{ previous: TagRow; updated: TagRow }> {
  const [tag] = await db
    .select()
    .from(tags)
    .where(and(eq(tags.id, id), eq(tags.userId, userId)))
    .limit(1);

  if (!tag) throw new Error('Tag not found');

  const trimmedName = changes.name !== undefined ? changes.name.trim() : tag.name;
  if (!trimmedName) throw new Error('Tag name is required');
  if (changes.scope !== undefined && !isTagScope(changes.scope)) throw new Error('Unknown tag scope');

  if (tag.name !== trimmedName) {
    const existing = await db
      .select()
      .from(tags)
      .where(and(eq(tags.name, trimmedName), eq(tags.userId, userId)))
      .limit(1);
    if (existing.length > 0) {
      throw new Error(`Tag '${trimmedName}' already exists`);
    }
  }

  const reparent = changes.parentId !== undefined && changes.parentId !== tag.parentId;
  if (reparent) await assertTagNesting(userId, new Map([[id, changes.parentId!]]));

  const [updated] = await db
    .update(tags)
    .set({
      name: trimmedName,
      ...(changes.color !== undefined && { color: changes.color }),
      ...(changes.scope !== undefined && { scope: changes.scope }),
      ...(reparent && { parentId: changes.parentId }),
      ...(changes.archived !== undefined && { isArchived: changes.archived ? 1 : 0 }),
    })
    .where(eq(tags.id, id))
    .returning();
  if (reparent) await renumberTags(userId);

  // Events store the tag by name.
  if (tag.name !== trimmedName) {
    await db
      .update(events)
      .set({ tag: trimmedName })
      .where(and(eq(events.tag, tag.name), eq(events.userId, userId)));
  }

  return { previous: tag, updated };
}

export interface TagSnapshot {
  tag: TagRow;
  eventIds: number[];
  taskIds: number[];
  childIds: number[];
}

/** Returns what the tag was attached to, so it can be put back. */
export async function deleteTagForUser(userId: number, id: number): Promise<TagSnapshot> {
  const [tag] = await db
    .select()
    .from(tags)
    .where(and(eq(tags.id, id), eq(tags.userId, userId)))
    .limit(1);

  if (!tag) throw new Error('Tag not found');

  const tagged = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.tag, tag.name), eq(events.userId, userId)));
  const links = await db
    .select({ taskId: taskTags.taskId })
    .from(taskTags)
    .where(eq(taskTags.tagId, id));
  const children = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.parentId, id), eq(tags.userId, userId)));

  // Subtags outlive their parent as top-level tags.
  await db
    .update(tags)
    .set({ parentId: null })
    .where(and(eq(tags.parentId, id), eq(tags.userId, userId)));

  await db
    .update(events)
    .set({ tag: null })
    .where(and(eq(events.tag, tag.name), eq(events.userId, userId)));

  // Task links reference the tag row, so they have to go first.
  await db.delete(taskTags).where(eq(taskTags.tagId, id));

  await db.delete(tags).where(eq(tags.id, id));

  return {
    tag,
    eventIds: tagged.map((e) => e.id),
    taskIds: links.map((l) => l.taskId),
    childIds: children.map((c) => c.id),
  };
}
