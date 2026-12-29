import { clockRangeLabel } from '@/lib/clockLabel';
import { hoursLabel, type LifetimeEvents } from '@/lib/lifetime';

export const startOf = (data: LifetimeEvents, e: number) => new Date(data.starts[e] * 60_000);

/** When an event happened: "Wed, Dec 16, 2026" and "3:30 – 6pm, 2.5h". */
export function eventTime(data: LifetimeEvents, e: number) {
  const start = startOf(data, e);
  const startMin = start.getHours() * 60 + start.getMinutes();
  return {
    day: start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
    time: `${clockRangeLabel(startMin, startMin + data.durations[e])}, ${hoursLabel(data.durations[e])}`,
  };
}
