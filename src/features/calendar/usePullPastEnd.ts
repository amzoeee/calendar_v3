'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';

// How far a drag has to go past the end before letting go counts.
const TRIGGER_PX = 72;
// The scroller trails the finger, up to this far.
const DRAG_RATIO = 0.6;
const MAX_OFFSET_PX = 56;

export type PullDirection = 'up' | 'down';

export interface Pull {
  /** 'down' is past the bottom, 'up' past the top. */
  direction: PullDirection;
  /** Letting go now calls onPull. */
  ready: boolean;
}

/**
 * Calls onPull when a scroller is dragged past its top or bottom and let go.
 * The drag has to start at that end, so a scroll that only reaches it doesn't count.
 */
export function usePullPastEnd(ref: RefObject<HTMLElement | null>, onPull: (direction: PullDirection) => void): Pull | null {
  const [pull, setPull] = useState<Pull | null>(null);
  const callback = useRef(onPull);
  useEffect(() => {
    callback.current = onPull;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    let start: { x: number; y: number; atTop: boolean; atBottom: boolean } | null = null;
    let current: Pull | null = null;

    const update = (next: Pull | null, offset = 0) => {
      el.style.transition = next ? '' : 'transform 0.2s';
      el.style.transform = offset ? `translateY(${offset}px)` : '';
      if (next?.direction !== current?.direction || next?.ready !== current?.ready) setPull(next);
      current = next;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        start = null;
        update(null);
        return;
      }
      const { clientX: x, clientY: y } = e.touches[0];
      start = {
        x,
        y,
        atTop: el.scrollTop <= 0,
        atBottom: el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!start) return;
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      const direction: PullDirection = dy < 0 ? 'down' : 'up';
      const pulling = Math.abs(dy) > Math.abs(dx) && (direction === 'down' ? start.atBottom : start.atTop);
      if (!pulling) {
        // An ordinary scroll or a sideways swipe, unless a pull is already under way.
        if (!current) start = null;
        else update(null);
        return;
      }
      // Also keeps the browser's own pull-to-refresh away.
      if (e.cancelable) e.preventDefault();
      const offset = Math.min(Math.abs(dy) * DRAG_RATIO, MAX_OFFSET_PX);
      update({ direction, ready: Math.abs(dy) >= TRIGGER_PX }, direction === 'down' ? -offset : offset);
    };

    const onTouchEnd = () => {
      const released = current;
      start = null;
      update(null);
      if (released?.ready) callback.current(released.direction);
    };

    const onTouchCancel = () => {
      start = null;
      update(null);
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchCancel);
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [ref]);

  return pull;
}
