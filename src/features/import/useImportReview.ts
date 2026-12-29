import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { restoreEventsAction, type EventSnapshot } from '@/features/events/server/actions';
import { listPendingEventsAction, overridePendingDateAction, retagPendingEventsAction } from './server/actions';
import { reviewDays, withSelection, type ReviewFilter } from './reviewRows';
import { pluralEvents } from './useImportActions';

type Staged = Awaited<ReturnType<typeof listPendingEventsAction>>;

interface Notice {
  text: string;
  /** What Undo puts back. */
  previous?: EventSnapshot[];
}

/** The staged events, which are shown and selected, and what the review panel does to them. */
export function useImportReview() {
  const router = useRouter();
  const [staged, setStaged] = useState<Staged | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const anchor = useRef<number | null>(null);

  useEffect(() => {
    listPendingEventsAction().then(setStaged);
  }, []);

  const events = staged?.events ?? [];
  const days = reviewDays(events, { filter, query, selected });
  const shown = days.flatMap((d) => d.rows.map((r) => r.id));

  const select = (ids: number[], on: boolean) => {
    setSelected((s) => withSelection(s, ids, on));
    setNotice(null);
  };

  /** With `range`, everything between this row and the last one clicked follows it. */
  const toggle = (id: number, range: boolean) => {
    const from = range && anchor.current !== null ? shown.indexOf(anchor.current) : -1;
    const to = shown.indexOf(id);
    select(from < 0 ? [id] : shown.slice(Math.min(from, to), Math.max(from, to) + 1), !selected.has(id));
    anchor.current = id;
  };

  const run = async (change: () => Promise<Notice | null>) => {
    setBusy(true);
    try {
      const result = await change();
      setStaged(await listPendingEventsAction());
      router.refresh();
      setNotice(result);
    } catch {
      setNotice({ text: 'Something went wrong. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  const applyTag = (tag: string | null) =>
    run(async () => {
      const res = await retagPendingEventsAction([...selected], tag);
      if ('error' in res) return { text: res.error ?? 'Something went wrong. Try again.' };
      setSelected(new Set());
      const count = pluralEvents(res.previous.length);
      return { text: tag ? `Tagged ${count} ${tag}` : `Removed the tag from ${count}`, previous: res.previous };
    });

  const undoTag = (previous: EventSnapshot[]) =>
    run(async () => {
      await restoreEventsAction(previous);
      return null;
    });

  const moveTo = (date: string) =>
    run(async () => {
      const form = new FormData();
      form.set('newDate', date);
      await overridePendingDateAction(form);
      const day = new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
      return { text: `Moved to ${day}` };
    });

  return {
    loading: !staged,
    tags: staged?.tags ?? [],
    counts: { all: events.length, untagged: events.filter((e) => !e.tag).length },
    days,
    shown,
    query,
    setQuery,
    filter,
    setFilter,
    selected,
    select,
    toggle,
    clear: () => setSelected(new Set()),
    notice,
    busy,
    applyTag,
    undoTag,
    moveTo,
  };
}

export type ImportReview = ReturnType<typeof useImportReview>;
