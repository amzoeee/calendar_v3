/** What the phone calendar can show. List and Week are both /weekly. */
export type PhoneView = 'day' | 'list' | 'week';
export type PhoneWeekLayout = Exclude<PhoneView, 'day'>;

// A cookie so the server renders the right one first.
export const PHONE_WEEK_COOKIE = 'phone-week';

export const parsePhoneWeekLayout = (value: string | undefined): PhoneWeekLayout => (value === 'week' ? 'week' : 'list');
