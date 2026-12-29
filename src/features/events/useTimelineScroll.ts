import { useCallback, useEffect, type RefObject } from 'react';

const SCROLL_KEY = 'calendarScrollPos';
// A whole screen of empty night isn't useful the first time.
const FIRST_HOUR = 7;

/**
 * Keeps the timeline's scroll position between dates, shared by the day and
 * week views. Returns the function that saves it.
 */
export function useTimelineScroll(
  containerRef: RefObject<HTMLDivElement | null>,
  { zoomLevel, zoomLoaded }: { zoomLevel: number; zoomLoaded: boolean }
) {
  // At the default zoom the timeline can be too short to scroll as far as the saved position.
  useEffect(() => {
    const container = containerRef.current;
    // A link to an event does its own scrolling.
    if (!zoomLoaded || !container || new URLSearchParams(window.location.search).has('event')) return;
    const saved = localStorage.getItem(SCROLL_KEY);
    container.scrollTop = saved ? parseInt(saved, 10) : FIRST_HOUR * zoomLevel - 10;
    // Only once, when the zoom is in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomLoaded]);

  return useCallback(() => {
    const container = containerRef.current;
    // Hidden, it would save 0.
    if (container?.clientHeight) localStorage.setItem(SCROLL_KEY, String(container.scrollTop));
  }, [containerRef]);
}
