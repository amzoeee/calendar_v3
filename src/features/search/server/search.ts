import { countEventsByTag, searchEvents } from '@/features/events/server/queries';
import { getTags } from '@/features/tags/server/queries';
import type { SearchPage, TagMatch } from '../types';

export const PAGE_SIZE = 25;
const MAX_TAGS = 5;

type TagRow = Awaited<ReturnType<typeof getTags>>[number];

/** The tag's own name plus its subtags'. */
const familyOf = (tags: TagRow[], tag: TagRow) => [tag, ...tags.filter((t) => t.parentId === tag.id)].map((t) => t.name);

/** Tags whose name contains `text`, most used first. */
async function matchingTags(userId: number, tags: TagRow[], text: string): Promise<TagMatch[]> {
  const q = text.toLowerCase();
  const hits = tags.filter((t) => t.name.toLowerCase().includes(q));
  if (!hits.length) return [];

  const counts = await countEventsByTag(userId);
  return hits
    .map((t) => ({
      name: t.name,
      color: t.color,
      count: familyOf(tags, t).reduce((sum, name) => sum + (counts.get(name) ?? 0), 0),
    }))
    .filter((t) => t.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_TAGS);
}

/**
 * One page of calendar search. Text matches titles and notes only; tags with a
 * matching name come back separately, and passing one as `tagName` limits the
 * events to it and its subtags.
 */
export async function searchCalendar(
  userId: number,
  { text, tagName, offset }: { text: string; tagName: string | null; offset: number },
): Promise<SearchPage> {
  if (!text && !tagName) return { events: [], tags: [], hasMore: false };

  const allTags = await getTags(userId);
  const tag = tagName ? allTags.find((t) => t.name === tagName) : undefined;
  if (tagName && !tag) return { events: [], tags: [], hasMore: false };

  const [rows, tags] = await Promise.all([
    searchEvents(userId, { text, tags: tag && familyOf(allTags, tag) }, PAGE_SIZE + 1, offset),
    tag || offset > 0 ? [] : matchingTags(userId, allTags, text),
  ]);
  return { events: rows.slice(0, PAGE_SIZE), tags, hasMore: rows.length > PAGE_SIZE };
}
