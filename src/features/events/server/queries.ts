import { db } from '@/db';
import { events as eventsTable } from '@/db/schema';
import { eq, and, or, gte, lt, like, desc, inArray, sql } from 'drizzle-orm';

/** Every event, pending included, that touches [startStr, endStr). */
export async function getEventsOverlapping(userId: number, startStr: string, endStr: string) {
  return db
    .select()
    .from(eventsTable)
    .where(
      and(
        eq(eventsTable.userId, userId),
        or(
          // Event starts within the range
          and(
            gte(eventsTable.startDatetime, startStr),
            lt(eventsTable.startDatetime, endStr)
          ),
          // Event ends within the range
          and(
            gte(eventsTable.endDatetime, startStr),
            lt(eventsTable.endDatetime, endStr)
          ),
          // Event fully spans the range (starts before, ends after)
          and(
            lt(eventsTable.startDatetime, startStr),
            gte(eventsTable.endDatetime, endStr)
          )
        )
      )
    )
    .orderBy(eventsTable.startDatetime);
}

/** Non-pending events, optionally only those with `tag`. */
export async function getApprovedEvents(userId: number, tag?: string | null) {
  if (tag) {
    return db
      .select()
      .from(eventsTable)
      .where(
        and(
          eq(eventsTable.userId, userId),
          eq(eventsTable.tag, tag),
          eq(eventsTable.isPending, 0)
        )
      );
  }
  return db
    .select()
    .from(eventsTable)
    .where(
      and(
        eq(eventsTable.userId, userId),
        eq(eventsTable.isPending, 0)
      )
    );
}

interface EventFilter {
  /** Text in the title or description. */
  text?: string;
  /** Whether `text` may match the tag's name too. */
  matchTagNames?: boolean;
  /** Only events with one of these tags. */
  tags?: string[];
  /** Only events starting within [from, to). */
  from?: string;
  to?: string;
}

/** Newest first. */
export async function searchEvents(userId: number, filter: EventFilter, limit: number, offset: number) {
  const pattern = `%${filter.text}%`;

  return db
    .select({
      id: eventsTable.id,
      title: eventsTable.title,
      description: eventsTable.description,
      startDatetime: eventsTable.startDatetime,
      endDatetime: eventsTable.endDatetime,
      tag: eventsTable.tag,
    })
    .from(eventsTable)
    .where(
      and(
        eq(eventsTable.userId, userId),
        eq(eventsTable.isPending, 0),
        filter.from ? gte(eventsTable.startDatetime, filter.from) : undefined,
        filter.to ? lt(eventsTable.startDatetime, filter.to) : undefined,
        filter.tags ? inArray(eventsTable.tag, filter.tags) : undefined,
        filter.text
          ? or(
              like(eventsTable.title, pattern),
              like(eventsTable.description, pattern),
              filter.matchTagNames ? like(eventsTable.tag, pattern) : undefined
            )
          : undefined
      )
    )
    .orderBy(desc(eventsTable.startDatetime))
    .limit(limit)
    .offset(offset);
}

/** How many non-pending events carry each tag. */
export async function countEventsByTag(userId: number): Promise<Map<string | null, number>> {
  const rows = await db
    .select({ tag: eventsTable.tag, count: sql<number>`count(*)` })
    .from(eventsTable)
    .where(and(eq(eventsTable.userId, userId), eq(eventsTable.isPending, 0)))
    .groupBy(eventsTable.tag);
  return new Map(rows.map((r) => [r.tag, r.count]));
}

export async function insertApprovedEvent(
  userId: number,
  event: { startDatetime: string; endDatetime: string; title: string; description: string; tag: string | null }
) {
  await db.insert(eventsTable).values({ ...event, userId, isPending: 0 });
}
