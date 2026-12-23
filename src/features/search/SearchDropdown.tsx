'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const WIDTH = 460;
const MARGIN = 8;

interface Props {
  anchor: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onNearEnd: () => void;
  children: React.ReactNode;
}

/** The panel under the search box, portalled so the calendar can't clip it. */
export default function SearchDropdown({ anchor, onClose, onNearEnd, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);

  useLayoutEffect(() => {
    const place = () => setRect(anchor.current?.getBoundingClientRect() ?? null);
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor]);

  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!anchor.current?.contains(t) && !ref.current?.contains(t)) close.current();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [anchor]);

  if (!rect) return null;
  const top = rect.bottom + MARGIN;
  return createPortal(
    <div
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 48) onNearEnd();
      }}
      onWheel={(e) => e.stopPropagation()}
      style={{
        top,
        right: Math.max(MARGIN, window.innerWidth - rect.right),
        width: Math.min(WIDTH, window.innerWidth - MARGIN * 2),
        maxHeight: `min(560px, calc(100dvh - ${top + MARGIN}px))`,
      }}
      className="fixed z-[100] overflow-y-auto overscroll-contain px-2 pb-2 rounded-xl bg-secondary border border-border shadow-2xl"
    >
      {children}
    </div>,
    document.body,
  );
}
