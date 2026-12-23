'use client';

import { useState } from 'react';

/**
 * A tooltip that follows the mouse. Spread `tipProps(text)` on what it
 * describes and render `tip` once. Touch has no hover, so it shows nothing.
 */
export function useHoverTip() {
  const [at, setAt] = useState<{ x: number; y: number; text: string } | null>(null);

  const tipProps = (text: string) => ({
    onPointerMove: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') setAt({ x: e.clientX, y: e.clientY, text });
    },
    onPointerLeave: () => setAt(null),
  });

  const tip = at && (
    <div
      role="tooltip"
      className="fixed z-50 -translate-x-1/2 -translate-y-full pointer-events-none whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-lg"
      style={{ left: at.x, top: at.y - 10 }}
    >
      {at.text}
    </div>
  );

  return { tipProps, tip };
}

export type TipProps = ReturnType<typeof useHoverTip>['tipProps'];
