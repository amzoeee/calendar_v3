/** Whether stats leave out weekends. In a cookie, so it holds across periods and visits. */
export const WEEKDAYS_ONLY_COOKIE = 'statsWeekdaysOnly';

export const parseWeekdaysOnly = (value: string | undefined) => value === '1';
