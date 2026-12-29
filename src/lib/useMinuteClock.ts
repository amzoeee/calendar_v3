'use client';

import { useSyncExternalStore } from 'react';

const subscribe = (onChange: () => void) => {
  const id = setInterval(onChange, 30_000);
  return () => clearInterval(id);
};
const minuteNow = () => Math.floor(Date.now() / 60_000);

/** The current time, ticking each minute; null during server render and hydration. */
export function useMinuteClock(): Date | null {
  const minute = useSyncExternalStore(subscribe, minuteNow, () => null);
  return minute === null ? null : new Date(minute * 60_000);
}
