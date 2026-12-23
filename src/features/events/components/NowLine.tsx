'use client';

import { useMinuteClock } from '@/lib/useMinuteClock';

/** The current time across today's column. */
export default function NowLine({ zoomLevel, dot = true }: { zoomLevel: number; dot?: boolean }) {
  const now = useMinuteClock();
  if (!now) return null;
  const top = ((now.getHours() * 60 + now.getMinutes()) / 60) * zoomLevel - 1;
  return (
    <div data-now-line className="absolute inset-x-0 z-10 h-0.5 bg-primary pointer-events-none" style={{ top }}>
      {dot && <span className="absolute -left-1.25 -top-1 h-2.5 w-2.5 rounded-full bg-primary" />}
    </div>
  );
}
