'use client';

import { useMemo } from 'react';
import { UNTAGGED_COLOR } from '@/features/events/positionEvents';
import type { Hours } from '../dayHours';

export interface StatsTag {
  id: number;
  name: string;
  color: string;
  parentId: number | null;
}

/** Colors for tag names, and the order tags stack in so charts line up. */
export function useTagStyle(tags: StatsTag[]) {
  return useMemo(() => {
    const byName = new Map(tags.map((t, i) => [t.name, { color: t.color, order: i }]));
    const order = (name: string) => byName.get(name)?.order ?? Infinity;
    return {
      colorOf: (name: string) => byName.get(name)?.color ?? UNTAGGED_COLOR,
      stack: (hours: Hours) =>
        Object.entries(hours).sort(([a], [b]) => (order(a) === order(b) ? 0 : order(a) - order(b))),
    };
  }, [tags]);
}

export type TagStyle = ReturnType<typeof useTagStyle>;
