import { useEffect, useState } from 'react';
import type { SearchPage } from './types';

const DEBOUNCE_MS = 250;

interface Loaded extends SearchPage {
  key: string;
  failed?: boolean;
}

async function fetchPage(text: string, tagName: string | null, offset: number): Promise<SearchPage | null> {
  const params = new URLSearchParams({ q: text, offset: String(offset) });
  if (tagName) params.set('tag', tagName);
  try {
    const res = await fetch(`/api/events/search?${params}`);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/**
 * Results for the text and tag in the search box. The last results stay while
 * new ones load, so the list doesn't flicker as you type.
 */
export function useEventSearch(query: string, tagName: string | null) {
  const text = query.trim();
  const key = JSON.stringify([text, tagName]);
  const active = text !== '' || tagName !== null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    if (!active) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const page = await fetchPage(text, tagName, 0);
      if (!stale) setLoaded(page ? { key, ...page } : { key, events: [], tags: [], hasMore: false, failed: true });
    }, text ? DEBOUNCE_MS : 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [active, text, tagName, key]);

  const loadMore = async () => {
    if (loadingMore || !loaded?.hasMore || loaded.key !== key) return;
    setLoadingMore(true);
    const page = await fetchPage(text, tagName, loaded.events.length);
    if (page) {
      setLoaded((l) => (l?.key === key ? { ...l, events: [...l.events, ...page.events], hasMore: page.hasMore } : l));
    }
    setLoadingMore(false);
  };

  return {
    text,
    active,
    results: active ? loaded : null,
    loadingMore,
    loadMore,
    reset: () => setLoaded(null),
  };
}
