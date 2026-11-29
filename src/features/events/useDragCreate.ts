'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { anchorMinute, clickRange, dragRange, type MinuteRange } from './dragCreate';

// Movement under this is a click, not a drag.
const DRAG_THRESHOLD_PX = 4;
// A touch held this long, within the slop, starts a sweep instead of a scroll.
const HOLD_MS = 400;
const HOLD_SLOP_PX = 10;
// Within this of the scroller's top or bottom, a sweep scrolls it, faster nearer the edge.
const EDGE_PX = 48;
const EDGE_MAX_SPEED_PX = 14;
const HOUR_MIN = 60;

interface Gesture {
  date: string;
  el: HTMLElement;
  pointerId: number;
  touch: boolean;
  anchor: number;
  startX: number;
  startY: number;
  lastY: number;
  /** Touch only: the hold has fired, so this touch is a sweep. */
  held: boolean;
  /** Where the finger was when the hold fired; moving off it starts the sweep. */
  heldY: number;
  dragging: boolean;
  timer: number | null;
  frame: number | null;
}

/**
 * Click or drag on an empty day column to sweep out a new event's range.
 * `bind(date)` goes on an element whose top is that day's midnight; `onCreate`
 * gets the range on release. While `suspended` (an editor is open), a press
 * only closes that editor. The bound element should be `select-none` so a
 * sweep doesn't select text.
 *
 * Touch is left to scroll unless `touchHold`: then holding still starts the
 * sweep (an hour from the slot under the finger), and `attachTouch` has to go on
 * the bound element too, to stop the page scrolling under it.
 *
 * With `scroller`, a sweep near the top or bottom of the element it returns scrolls it.
 */
export function useDragCreate({
  zoomLevel,
  suspended,
  touchHold = false,
  scroller,
  onCreate,
}: {
  zoomLevel: number;
  suspended: boolean;
  touchHold?: boolean;
  scroller?: () => HTMLElement | null;
  onCreate: (date: string, range: MinuteRange, e: React.PointerEvent) => void;
}) {
  const gesture = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<(MinuteRange & { date: string }) | null>(null);

  const minuteAt = (g: Gesture, clientY: number) => ((clientY - g.el.getBoundingClientRect().top) / zoomLevel) * 60;

  const holdRange = (g: Gesture): MinuteRange => ({ startMin: g.anchor, endMin: Math.min(g.anchor + HOUR_MIN, 24 * 60) });

  const rangeAt = (g: Gesture, clientY: number): MinuteRange => {
    if (g.touch) return g.dragging ? dragRange(g.anchor, minuteAt(g, clientY)) : holdRange(g);
    return g.dragging ? dragRange(g.anchor, minuteAt(g, clientY)) : clickRange(minuteAt(g, clientY));
  };

  const show = (g: Gesture) => {
    const r = rangeAt(g, g.lastY);
    setPreview((p) => (p && p.startMin === r.startMin && p.endMin === r.endMin ? p : { date: g.date, ...r }));
  };

  // Runs every frame while a sweep is live; scrolls only near an edge.
  const autoScroll = () => {
    const g = gesture.current;
    const el = scroller?.();
    if (!g || !el) return;
    const rect = el.getBoundingClientRect();
    const intoTop = rect.top + EDGE_PX - g.lastY;
    const intoBottom = g.lastY - (rect.bottom - EDGE_PX);
    const into = Math.max(intoTop, intoBottom);
    if (into > 0) {
      const speed = Math.ceil((Math.min(into, EDGE_PX) / EDGE_PX) * EDGE_MAX_SPEED_PX);
      el.scrollTop += intoTop > 0 ? -speed : speed;
      show(g);
    }
    g.frame = requestAnimationFrame(autoScroll);
  };

  const end = () => {
    const g = gesture.current;
    if (g?.timer != null) clearTimeout(g.timer);
    if (g?.frame != null) cancelAnimationFrame(g.frame);
    gesture.current = null;
    setPreview(null);
  };

  useEffect(() => end, []);

  // Non-passive, so a held touch's moves can be kept from scrolling. Has to be
  // on the element before the touch starts, or the browser won't wait for it.
  const attachTouch = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const block = (e: TouchEvent) => {
      if (gesture.current?.held) e.preventDefault();
    };
    el.addEventListener('touchmove', block, { passive: false });
    return () => el.removeEventListener('touchmove', block);
  }, []);

  const bind = (date: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      const touch = e.pointerType === 'touch';
      if (e.button !== 0 || suspended || (touch && !touchHold) || gesture.current) return;
      if ((e.target as Element).closest('.event-card-clickable')) return;
      const el = e.currentTarget;
      const g: Gesture = {
        date,
        el,
        pointerId: e.pointerId,
        touch,
        anchor: 0,
        startX: e.clientX,
        startY: e.clientY,
        lastY: e.clientY,
        held: false,
        heldY: e.clientY,
        dragging: false,
        timer: null,
        frame: null,
      };
      g.anchor = anchorMinute(minuteAt(g, e.clientY));
      gesture.current = g;
      if (!touch) {
        el.setPointerCapture(e.pointerId);
        return;
      }
      g.timer = window.setTimeout(() => {
        g.timer = null;
        g.held = true;
        g.heldY = g.lastY;
        navigator.vibrate?.(10);
        show(g);
        g.frame = requestAnimationFrame(autoScroll);
      }, HOLD_MS);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const g = gesture.current;
      if (!g || g.pointerId !== e.pointerId) return;
      g.lastY = e.clientY;
      if (g.touch && !g.held) {
        // Moved before the hold fired: it's a scroll, which the browser now owns.
        if (Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > HOLD_SLOP_PX) end();
        return;
      }
      const from = g.touch ? g.heldY : g.startY;
      if (!g.dragging && Math.abs(e.clientY - from) < DRAG_THRESHOLD_PX) return;
      if (!g.dragging) {
        g.dragging = true;
        if (!g.touch) g.frame = requestAnimationFrame(autoScroll);
      }
      show(g);
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const g = gesture.current;
      if (!g || g.pointerId !== e.pointerId) return;
      const sweep = !g.touch || g.held;
      const range = rangeAt(g, e.clientY);
      end();
      if (sweep) onCreate(g.date, range, e);
    },
    onPointerCancel: end,
    // Android opens a context menu on a long press.
    onContextMenu: (e: React.MouseEvent) => {
      if (gesture.current?.touch) e.preventDefault();
    },
  });

  return { bind, preview, attachTouch };
}
