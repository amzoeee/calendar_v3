'use client';

import { useEffect, useRef, useState } from 'react';
import { anchorMinute, clickRange, dragRange, type MinuteRange } from './dragCreate';

// Movement under this is a click, not a drag.
const DRAG_THRESHOLD_PX = 4;
// Within this of the scroller's top or bottom, a sweep scrolls it, faster nearer the edge.
const EDGE_PX = 48;
const EDGE_MAX_SPEED_PX = 14;

interface Gesture {
  date: string;
  el: HTMLElement;
  pointerId: number;
  anchor: number;
  startY: number;
  lastY: number;
  dragging: boolean;
  frame: number | null;
}

/**
 * Click or drag on an empty day column to sweep out a new event's range.
 * `bind(date)` goes on an element whose top is that day's midnight; `onCreate`
 * gets the range on release. Touch is left alone, to scroll. While
 * `suspended` (an editor is open), a press only closes that editor. The bound
 * element should be `select-none` so a sweep doesn't select text.
 *
 * With `scroller`, a sweep near the top or bottom of the element it returns scrolls it.
 */
export function useDragCreate({
  zoomLevel,
  suspended,
  scroller,
  onCreate,
}: {
  zoomLevel: number;
  suspended: boolean;
  scroller?: () => HTMLElement | null;
  onCreate: (date: string, range: MinuteRange, e: React.PointerEvent) => void;
}) {
  const gesture = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<(MinuteRange & { date: string }) | null>(null);

  const minuteAt = (g: Gesture, clientY: number) => ((clientY - g.el.getBoundingClientRect().top) / zoomLevel) * 60;

  const rangeAt = (g: Gesture, clientY: number): MinuteRange =>
    g.dragging ? dragRange(g.anchor, minuteAt(g, clientY)) : clickRange(minuteAt(g, clientY));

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
    if (g?.frame != null) cancelAnimationFrame(g.frame);
    gesture.current = null;
    setPreview(null);
  };

  useEffect(() => end, []);

  const bind = (date: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || suspended || e.pointerType === 'touch' || gesture.current) return;
      if ((e.target as Element).closest('.event-card-clickable')) return;
      const el = e.currentTarget;
      const g: Gesture = {
        date,
        el,
        pointerId: e.pointerId,
        anchor: 0,
        startY: e.clientY,
        lastY: e.clientY,
        dragging: false,
        frame: null,
      };
      g.anchor = anchorMinute(minuteAt(g, e.clientY));
      gesture.current = g;
      el.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const g = gesture.current;
      if (!g || g.pointerId !== e.pointerId) return;
      g.lastY = e.clientY;
      if (!g.dragging && Math.abs(e.clientY - g.startY) < DRAG_THRESHOLD_PX) return;
      if (!g.dragging) {
        g.dragging = true;
        g.frame = requestAnimationFrame(autoScroll);
      }
      show(g);
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const g = gesture.current;
      if (!g || g.pointerId !== e.pointerId) return;
      const range = rangeAt(g, e.clientY);
      end();
      onCreate(g.date, range, e);
    },
    onPointerCancel: end,
  });

  return { bind, preview };
}
