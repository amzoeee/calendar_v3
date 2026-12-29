'use client';

import { BARE_ICON } from '@/app/components/buttonStyles';
import { useMemo } from 'react';
import { Search, X } from 'lucide-react';
import { hoursLabel, topTitles } from '@/lib/lifetime';
import { groupTagHours } from '@/lib/tagHours';
import { normalizeTitle } from '@/lib/titleParts';
import EventRows, { type EventRow } from './EventRows';
import TagRows, { type TagRow } from './TagRows';
import type { LifetimeModel, LifetimeTag } from './useLifetimeData';

const MAX_EVENTS = 30;

/** What the panel shows with nothing selected: a search box over every tag, or what matches. */
export default function LifetimeList({
  model,
  tags,
  query,
  onQuery,
  hidden,
  onToggleTag,
  onOpenTag,
  onOpenTitle,
  onOpenQuery,
}: {
  model: LifetimeModel;
  tags: LifetimeTag[];
  query: string;
  onQuery: (query: string) => void;
  hidden: ReadonlySet<number>;
  onToggleTag: (tag: number) => void;
  onOpenTag: (tag: number) => void;
  onOpenTitle: (title: number) => void;
  onOpenQuery: () => void;
}) {
  const { data, index, tagTotalMin, nameOf, colorOf } = model;
  const q = normalizeTitle(query);

  // Subtags sit under their parent, whose hours include them.
  const allTags = useMemo<TagRow[]>(() => {
    const hours = Object.fromEntries([...tagTotalMin].map(([g, min]) => [nameOf(g), min]));
    const row = (name: string, min: number, nested: boolean): TagRow => {
      const tag = data.tagNames.indexOf(name);
      return { tag, name, color: colorOf(tag), min, nested };
    };
    return groupTagHours(hours, tags).flatMap((g) => [
      row(g.root, g.total, false),
      ...g.members.filter((m) => m !== g.root).map((m) => row(m, hours[m], true)),
    ]);
  }, [tagTotalMin, data, tags, nameOf, colorOf]);

  const tagRows = q
    ? allTags.filter((t) => normalizeTitle(t.name).includes(q)).map((t) => ({ ...t, nested: false }))
    : allTags;

  const found = useMemo(
    () => (q ? topTitles(data, (e) => index.keys[data.titleIdx[e]].includes(q)) : []),
    [q, data, index],
  );
  const eventRows: EventRow[] = found
    .slice(0, MAX_EVENTS)
    .map((f) => ({ key: f.title, name: data.titles[f.title], min: f.min, color: colorOf(f.tag), onOpen: () => onOpenTitle(f.title) }));

  return (
    <div>
      <label className="flex items-center gap-2 h-9 px-2.5 rounded-lg bg-card border border-border focus-within:ring-1 focus-within:ring-primary">
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
        <input
          type="text"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onQuery('');
          }}
          placeholder="Search tags and events"
          aria-label="Search tags and events"
          autoComplete="off"
          className="flex-1 min-w-0 bg-transparent text-[13px] placeholder:text-muted-foreground focus:outline-none"
        />
        {query && (
          <button type="button" onClick={() => onQuery('')} aria-label="Clear search" className={BARE_ICON}>
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </label>

      {tagRows.length > 0 && (
        <section className="mt-5">
          <div className="flex items-baseline justify-between mb-2 pr-6">
            <h2 className="text-sm md:text-base font-semibold">Tags</h2>
            {!q && (
              <span className="text-xs md:text-[13px] font-semibold">
                {hoursLabel(data.durations.reduce((a, b) => a + b, 0))}
              </span>
            )}
          </div>
          <TagRows rows={tagRows} hidden={hidden} onOpen={onOpenTag} onToggle={onToggleTag} />
        </section>
      )}

      {found.length > 0 && (
        <section className="mt-5">
          <h2 className="mb-2 text-sm md:text-base font-semibold">Events</h2>
          {found.length > 1 && (
            <EventRows
              rows={[{ key: 'all', name: `All with “${query.trim()}”`, min: found.reduce((a, f) => a + f.min, 0), onOpen: onOpenQuery }]}
            />
          )}
          <EventRows rows={eventRows} />
        </section>
      )}

      {q && tagRows.length === 0 && found.length === 0 && (
        <p className="mt-5 text-[13px] md:text-sm text-muted-foreground">Nothing found</p>
      )}
    </div>
  );
}
