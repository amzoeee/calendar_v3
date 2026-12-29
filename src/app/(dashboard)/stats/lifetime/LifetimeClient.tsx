'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isInsideModal } from '@/app/components/ConfirmDialog';
import PageHeader from '@/app/components/PageHeader';
import PhoneHeader from '@/app/components/phone/PhoneHeader';
import { useUndo } from '@/app/components/UndoToast';
import { restoreEventsAction } from '@/features/events/server/actions';
import {
  computeStats,
  EXACT,
  matchEvents,
  rangeSearch,
  RELATED,
  topTitles,
  type Focus,
  type LifetimeEvents,
  type LifetimeRange,
} from '@/lib/lifetime';
import { normalizeTitle } from '@/lib/titleParts';
import { track } from '@/lib/track';
import type { WeekStart } from '@/lib/week';
import type { BulkResult, BulkTarget } from './BulkEdit';
import type { EventRow } from './EventRows';
import EventTip from './EventTip';
import LifetimeChart from './LifetimeChart';
import LifetimeDetails from './LifetimeDetails';
import LifetimeList from './LifetimeList';
import { RangeDates, RangePresets } from './RangePicker';
import { useLifetimeData, type LifetimeTag } from './useLifetimeData';

const MAX_EVENT_ROWS = 5;
const NONE_HIDDEN: ReadonlySet<number> = new Set();

const count = (n: number) => `${n.toLocaleString()} event${n === 1 ? '' : 's'}`;

function bulkMessage(renamed: number, retagged: number): string {
  if (renamed && retagged) return `Renamed ${count(renamed)}, retagged ${count(retagged)}`;
  if (renamed) return `Renamed ${count(renamed)}`;
  return retagged ? `Retagged ${count(retagged)}` : 'Nothing needed changing';
}

interface LifetimeClientProps {
  data: LifetimeEvents;
  tags: LifetimeTag[];
  todayStr: string;
  weekStart: WeekStart;
  initialRange: LifetimeRange;
}

export default function LifetimeClient({ data: allData, tags, todayStr, weekStart, initialRange }: LifetimeClientProps) {
  const [range, setRange] = useState(initialRange);
  const model = useLifetimeData(allData, tags, todayStr, range);
  const { hydrated, hasEvents, firstDay, lastDay, data, segments, index, tagTotalMin, colorOf, nameOf, subtagsOf } = model;

  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState<Focus | null>(null);
  // The clicked event's id. Its index would change with the range.
  const [pickedId, setPickedId] = useState<number | null>(null);
  const [hover, setHover] = useState<{ event: number; x: number; y: number } | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<number>>(NONE_HIDDEN);

  const picked = useMemo(() => {
    const e = pickedId === null ? -1 : data.ids.indexOf(pickedId);
    return e === -1 ? null : e;
  }, [data, pickedId]);

  const select = useCallback((next: Focus | null, eventId: number | null = null) => {
    setFocus(next);
    setPickedId(eventId);
  }, []);
  const openTag = (tag: number) => select({ kind: 'tag', tag, subtags: subtagsOf(tag) });
  const openTitle = (title: number) => select({ kind: 'title', title, part: null, event: null });

  // With something selected, a click anywhere on the chart closes it, bars included.
  const onChartSelect = (event: number | null) => {
    setHover(null);
    setQuery('');
    if (focus || event === null) select(null);
    else select({ kind: 'title', title: data.titleIdx[event], part: null, event }, data.ids[event]);
  };
  const onHover = useCallback((event: number | null, x: number, y: number) => {
    setHover(event === null ? null : { event, x, y });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !isInsideModal(e.target)) select(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [select]);

  const toggleTag = (tag: number) =>
    setHidden((prev) => {
      const next = new Set(prev);
      const show = prev.has(tag);
      for (const g of [tag, ...subtagsOf(tag)]) {
        if (show) next.delete(g);
        else next.add(g);
      }
      return next;
    });

  // ---- What's lit in the chart ----------------------------------------------
  const levels = useMemo(() => (focus ? matchEvents(data, index, focus) : null), [data, index, focus]);
  // A search is one group: a title that is exactly the text doesn't outrank the rest.
  const shownLevels = useMemo(
    () => (levels && focus?.kind === 'query' ? levels.map((l) => (l ? EXACT : 0)) : levels),
    [levels, focus],
  );
  const typedLevels = useMemo(() => {
    const q = normalizeTitle(query);
    if (!q) return null;
    const lit = Uint8Array.from(data.titleIdx, (t) => (index.keys[t].includes(q) ? EXACT : 0));
    // Only tags matched, so there's nothing to pick out.
    return lit.includes(EXACT) ? lit : null;
  }, [query, data, index]);

  const stats = useMemo(
    () =>
      hydrated && shownLevels
        ? computeStats(data, segments, shownLevels, tagTotalMin, weekStart, firstDay, lastDay)
        : null,
    [hydrated, data, segments, shownLevels, tagTotalMin, weekStart, firstDay, lastDay],
  );

  // ---- The selection's panel ------------------------------------------------
  // For a title these are the longer titles it's part of.
  const eventRows = useMemo<EventRow[]>(() => {
    if (!focus || !shownLevels) return [];
    const level = focus.kind === 'title' ? RELATED : EXACT;
    return topTitles(data, (e) => shownLevels[e] === level)
      .slice(0, MAX_EVENT_ROWS)
      .map((t) => ({
        key: t.title,
        name: data.titles[t.title],
        min: t.min,
        onOpen: () => select({ kind: 'title', title: t.title, part: null, event: null }),
      }));
  }, [focus, shownLevels, data, select]);

  // Chips only help when the title splits into something other than itself.
  const parts = useMemo(() => {
    if (focus?.kind !== 'title') return [];
    const all = index.parts[focus.title];
    return all.length > 1 || (all.length === 1 && all[0] !== index.keys[focus.title]) ? all : [];
  }, [focus, index]);

  const focusTag = !focus ? -1 : focus.kind === 'tag' ? focus.tag : picked !== null ? data.tagIdx[picked] : (stats?.topTag?.tag ?? -1);
  const focusName = !focus
    ? ''
    : focus.kind === 'tag'
      ? nameOf(focus.tag)
      : focus.kind === 'query'
        ? `“${focus.q}”`
        : (focus.part ?? data.titles[focus.title]);

  // Back goes to the search it came from, or up to the event's tag.
  const parentTag = focus?.kind === 'title' && !query && focusTag !== -1 ? focusTag : null;
  const backLabel = query ? 'Search' : parentTag === null ? 'All tags' : nameOf(parentTag);
  const goBack = () => (parentTag === null ? select(null) : openTag(parentTag));

  // The events a rename or retag would touch, split by match level. A tag
  // spans unrelated titles, so there's nothing to rename.
  const bulkTarget = useMemo<BulkTarget | null>(() => {
    if (!focus || !levels || focus.kind === 'tag') return null;
    const exactIds: number[] = [];
    const relatedIds: number[] = [];
    levels.forEach((lvl, e) => {
      if (lvl) (lvl === EXACT ? exactIds : relatedIds).push(data.ids[e]);
    });
    if (focus.kind === 'query') {
      const q = normalizeTitle(focus.q);
      return { label: q, exactIds, relatedIds, renameFrom: q, renameMode: 'substring' };
    }
    const ps = index.parts[focus.title];
    const from = focus.part ?? (ps.length === 1 ? ps[0] : null);
    const title = data.titles[focus.title];
    // `from` is lowercase; when it's the whole title, start from how it's written.
    const label = from === null || from === index.keys[focus.title] ? title : from;
    return { label, exactIds, relatedIds, renameFrom: from, renameMode: 'word' };
  }, [focus, levels, index, data]);

  const { raiseUndo } = useUndo();
  // Title indices shift once the page reloads with the edit, so the selection
  // becomes a search for the new name instead.
  const onBulkApplied = ({ newName, renamed, retagged, previous }: BulkResult) => {
    setQuery(newName ?? '');
    select(newName ? { kind: 'query', q: newName } : null);
    raiseUndo({
      message: bulkMessage(renamed, retagged),
      undo: previous.length
        ? async () => {
            await restoreEventsAction(previous);
            setQuery('');
            select(null);
          }
        : null,
    });
  };

  const changeRange = (next: LifetimeRange) => {
    track('lifetime.range', { range: next.kind });
    setRange(next);
    setHover(null);
    window.history.replaceState(null, '', `${window.location.pathname}${rangeSearch(next)}`);
  };

  // A selection opens at its top; going back returns to the same place in the list.
  const panelRef = useRef<HTMLElement>(null);
  const listTop = useRef(0);
  const focusKey = focus && JSON.stringify([focus, pickedId]);
  useLayoutEffect(() => {
    if (panelRef.current) panelRef.current.scrollTop = focusKey ? 0 : listTop.current;
  }, [focusKey]);

  const rangeProps = { range, firstDay, lastDay, onChange: changeRange };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <PhoneHeader title="Lifetime">{hasEvents && <RangePresets {...rangeProps} compact />}</PhoneHeader>
      <RangeDates {...rangeProps} className="md:hidden px-4 pb-2" />
      <PageHeader title="Lifetime">
        <RangeDates {...rangeProps} />
        {hasEvents && <RangePresets {...rangeProps} />}
      </PageHeader>

      {!hasEvents ? (
        <p className="p-4 md:p-6 text-sm text-muted-foreground">No events logged yet</p>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          <div
            className="shrink-0 h-[min(20rem,42dvh)] md:h-[45dvh] lg:h-auto lg:flex-1 min-w-0 pt-1 px-2 md:p-4 lg:pt-5"
            onPointerLeave={() => setHover(null)}
            onClick={(e) => {
              // The space around the chart; the chart handles its own clicks.
              if (focus && e.target === e.currentTarget) onChartSelect(null);
            }}
          >
            {hydrated && (
              <LifetimeChart
                // Remount so its zoom resets to the new range.
                key={`${firstDay}:${lastDay}`}
                data={data}
                segments={segments}
                firstDay={firstDay}
                lastDay={lastDay}
                tagColors={model.colors}
                untaggedColor={model.untaggedColor}
                hiddenTags={focus ? NONE_HIDDEN : hidden}
                eventLevels={shownLevels ?? typedLevels}
                hovered={hover?.event ?? null}
                pinned={picked}
                onHover={onHover}
                onSelect={onChartSelect}
              />
            )}
          </div>

          <aside
            ref={panelRef}
            onScroll={(e) => {
              if (!focus) listTop.current = e.currentTarget.scrollTop;
            }}
            className="flex-1 min-h-0 lg:flex-none lg:w-90 overflow-y-auto border-t lg:border-t-0 lg:border-l border-border px-4 pt-4 pb-6 md:px-5 md:pt-5"
          >
            {focus ? (
              <LifetimeDetails
                key={focusKey}
                model={model}
                name={focusName}
                color={colorOf(focusTag)}
                backLabel={backLabel}
                onBack={goBack}
                event={picked}
                parts={parts}
                part={focus.kind === 'title' ? focus.part : null}
                onPart={(part) => focus.kind === 'title' && select({ ...focus, part }, pickedId)}
                stats={stats}
                events={eventRows}
                eventsTitle={focus.kind === 'title' ? 'Also part of' : 'Events'}
                shareOf={focus.kind !== 'tag' && stats?.topTag ? nameOf(stats.topTag.tag) : null}
                weekStart={weekStart}
                bulkTarget={bulkTarget}
                tags={tags}
                onBulkApplied={onBulkApplied}
              />
            ) : (
              <LifetimeList
                model={model}
                tags={tags}
                query={query}
                onQuery={setQuery}
                hidden={hidden}
                onToggleTag={toggleTag}
                onOpenTag={(tag) => {
                  track('lifetime.search', { suggestion: true, segment: false, tag: true });
                  openTag(tag);
                }}
                onOpenTitle={(title) => {
                  track('lifetime.search', { suggestion: true, segment: false, tag: false });
                  openTitle(title);
                }}
                onOpenQuery={() => {
                  track('lifetime.search', { suggestion: false, segment: false, tag: false });
                  select({ kind: 'query', q: query.trim() });
                }}
              />
            )}
          </aside>
        </div>
      )}

      {hover && hydrated && (
        <EventTip data={data} event={hover.event} x={hover.x} y={hover.y} color={colorOf(data.tagIdx[hover.event])} />
      )}
    </div>
  );
}
