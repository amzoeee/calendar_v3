'use client';

import type { RefObject } from 'react';
import { OVERLAY_WIDTH } from '@/lib/overlayPosition';
import { rangeToFields, type MinuteRange } from './dragCreate';
import { newEventRange } from './newEventRange';

const EDGE_GAP = 24;

/**
 * Opens a new-event draft from the + button. On a timeline it scrolls the
 * draft into view and pins the popover beside its day column (marked with
 * `data-day-column`); without one (mobile) the editor opens as a sheet.
 * `range` defaults to newEventRange.
 */
export function useStartNewEvent({
  containerRef,
  zoomLevel,
  anchorBeside,
  openNew,
  beforeOpen,
}: {
  containerRef: RefObject<HTMLDivElement | null>;
  zoomLevel: number;
  anchorBeside: (topMin: number, column: DOMRect, clientX: number) => void;
  openNew: (fields: ReturnType<typeof rangeToFields>) => void;
  beforeOpen?: () => void;
}) {
  return (day: string, range?: MinuteRange) => {
    if (!range) {
      const now = new Date();
      const isToday = day === now.toLocaleDateString('en-CA');
      range = newEventRange(isToday, now.getHours() * 60 + now.getMinutes());
    }
    beforeOpen?.();

    const container = containerRef.current;
    const column = container?.querySelector<HTMLElement>(`[data-day-column="${day}"]`);
    if (container && column && column.getClientRects().length > 0) {
      container.scrollTop = Math.max(0, (range.startMin / 60) * zoomLevel - container.clientHeight / 3);
      const rect = column.getBoundingClientRect();
      anchorBeside(range.startMin, rect, rect.right - OVERLAY_WIDTH - EDGE_GAP);
    }
    openNew(rangeToFields(day, range));
  };
}
