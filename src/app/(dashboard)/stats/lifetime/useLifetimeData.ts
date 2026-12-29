'use client';

import { UNTAGGED_COLOR } from '@/features/events/positionEvents';
import { useMemo, useSyncExternalStore } from 'react';
import {
  buildMatchIndex,
  buildSegments,
  columnOfDate,
  rangeColumns,
  sliceEvents,
  todayColumn,
  type LifetimeEvents,
  type LifetimeRange,
} from '@/lib/lifetime';

export interface LifetimeTag {
  id: number;
  name: string;
  color: string;
  isArchived: number;
  scope: string;
  parentId: number | null;
}

const noopSubscribe = () => () => {};

/** The events in `range`, indexed for the chart and its stats. Tags are indices into `data.tagNames`, -1 for untagged. */
export function useLifetimeData(allData: LifetimeEvents, tags: LifetimeTag[], todayStr: string, range: LifetimeRange) {
  // Columns and times depend on the browser's timezone, so they're only right
  // on the client.
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);

  const hasEvents = allData.starts.length > 0;
  const allSegments = useMemo(() => buildSegments(allData), [allData]);
  const { firstDay, lastDay } = rangeColumns(
    range,
    hasEvents ? allSegments.eventDay[0] : 0,
    hydrated ? todayColumn() : columnOfDate(todayStr),
  );
  const data = useMemo(
    () => (hydrated && range.kind !== 'all' ? sliceEvents(allData, allSegments.eventDay, firstDay, lastDay) : allData),
    [hydrated, range.kind, allData, allSegments, firstDay, lastDay],
  );

  const segments = useMemo(() => buildSegments(data), [data]);
  const index = useMemo(() => buildMatchIndex(data), [data]);

  const tagInfo = useMemo(() => {
    const byName = new Map(tags.map((t) => [t.name, t]));
    const colors = data.tagNames.map((n) => byName.get(n)?.color ?? UNTAGGED_COLOR);
    const subtags = data.tagNames.map((n) => {
      const id = byName.get(n)?.id;
      return id === undefined ? [] : tags.filter((t) => t.parentId === id).map((t) => data.tagNames.indexOf(t.name));
    });
    return {
      colors,
      colorOf: (g: number) => colors[g] ?? UNTAGGED_COLOR,
      nameOf: (g: number) => data.tagNames[g] ?? 'Untagged',
      subtagsOf: (g: number) => subtags[g] ?? [],
    };
  }, [data, tags]);

  const tagTotalMin = useMemo(() => {
    const totals = new Map<number, number>();
    data.tagIdx.forEach((g, e) => totals.set(g, (totals.get(g) ?? 0) + data.durations[e]));
    return totals;
  }, [data]);

  return { hydrated, hasEvents, firstDay, lastDay, data, segments, index, tagTotalMin, untaggedColor: UNTAGGED_COLOR, ...tagInfo };
}

export type LifetimeModel = ReturnType<typeof useLifetimeData>;
