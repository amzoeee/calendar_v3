// How many weeks the "Last n weeks" chart covers.
export const TREND_WEEKS = [4, 8, 12, 26] as const;
export type TrendWeeks = (typeof TREND_WEEKS)[number];
export const MAX_TREND_WEEKS = 26;

export const TREND_WEEKS_COOKIE = 'statsWeeks';

export function parseTrendWeeks(value: string | undefined): TrendWeeks {
  return TREND_WEEKS.find((n) => n === Number(value)) ?? 8;
}

export const trendLabel = (weeks: TrendWeeks) => (weeks === 26 ? '6 months' : `${weeks} weeks`);
