import { pacificDbStringToDate } from '@/lib/timezone';
import type { EventMatch, SearchPage, TagMatch } from './types';

export type ResultRow = { kind: 'tag'; tag: TagMatch } | { kind: 'event'; event: EventMatch; start: Date };

/** Rows under one heading. `from` is the first row's place in the whole list. */
export interface ResultSection {
  label: string;
  from: number;
  rows: ResultRow[];
}

const monthLabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

/** Matching tags, then events by month. */
export function resultSections({ tags, events }: SearchPage): ResultSection[] {
  const sections: ResultSection[] = [];
  if (tags.length) sections.push({ label: 'Tags', from: 0, rows: tags.map((tag) => ({ kind: 'tag', tag })) });

  events.forEach((event, i) => {
    const start = pacificDbStringToDate(event.startDatetime);
    const label = monthLabel(start);
    if (sections.at(-1)?.label !== label) sections.push({ label, from: tags.length + i, rows: [] });
    sections.at(-1)!.rows.push({ kind: 'event', event, start });
  });
  return sections;
}
