'use client';

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { usePinchZoom } from '@/lib/usePinchZoom';

const ZOOM_KEY = 'weeklyMobileZoom';
const DEFAULT_ZOOM = 44;
// 24px an hour fits a whole day on most phones.
const BOUNDS = { min: 24, max: 160 };

// The time at the top of the grid. Outlives the remount that changing weeks causes.
let topMin = 7 * 60;

/** Pixels per hour in the phone week grid, changed by pinching. Keeps the same hours in view between weeks. */
export function usePhoneGridZoom(gridRef: RefObject<HTMLDivElement | null>) {
  const [zoom, setZoom] = useState(DEFAULT_ZOOM);
  usePinchZoom(gridRef, zoom, setZoom, BOUNDS);
  // Until the first touch, the scroll position is ours to set.
  const touched = useRef(false);

  useEffect(() => {
    const saved = Number(localStorage.getItem(ZOOM_KEY));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring a stored preference after hydration
    if (saved > 0) setZoom(Math.min(BOUNDS.max, Math.max(BOUNDS.min, saved)));
  }, []);

  useEffect(() => {
    if (touched.current) localStorage.setItem(ZOOM_KEY, String(zoom));
  }, [zoom]);

  const restore = () => {
    if (gridRef.current && !touched.current) gridRef.current.scrollTop = (topMin / 60) * zoom;
  };
  useLayoutEffect(restore);
  // Again after the router has scrolled its new page to the top.
  useEffect(restore);

  return {
    zoom,
    gridProps: {
      onTouchStart: () => {
        touched.current = true;
      },
      onWheel: () => {
        touched.current = true;
      },
      onScroll: (e: React.UIEvent<HTMLDivElement>) => {
        if (touched.current) topMin = (e.currentTarget.scrollTop / zoom) * 60;
      },
    },
  };
}
