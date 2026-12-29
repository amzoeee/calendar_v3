import { DRAG_SNAP_MIN, type MinuteRange } from './dragCreate';

const DAY_MIN = 24 * 60;
const LENGTH_MIN = 60;
const DEFAULT_START_MIN = 9 * 60;

/** Where the + button's draft goes: now (snapped down) on today, 9am on any other day. */
export function newEventRange(isToday: boolean, nowMin: number): MinuteRange {
  const startMin = isToday
    ? Math.min(Math.floor(nowMin / DRAG_SNAP_MIN) * DRAG_SNAP_MIN, DAY_MIN - LENGTH_MIN)
    : DEFAULT_START_MIN;
  return { startMin, endMin: startMin + LENGTH_MIN };
}
