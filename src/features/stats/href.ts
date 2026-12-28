import type { Period } from './period';

export function statsHref(date: string, period: Period): string {
  return `/stats/${date}${period === 'week' ? '' : `?period=${period}`}`;
}
