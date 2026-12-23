import type { Period } from './period';

export const WEEKDAYS_ONLY_PARAM = 'weekdays_only';

export function statsHref(date: string, period: Period, weekdaysOnly: boolean): string {
  const params = new URLSearchParams();
  if (period !== 'week') params.set('period', period);
  if (weekdaysOnly) params.set(WEEKDAYS_ONLY_PARAM, 'true');
  const query = params.toString();
  return `/stats/${date}${query && `?${query}`}`;
}
