// The vocabulary the task-text grammar reads, as regex sources plus lookups.

const WEEKDAY_WORDS: [RegExp, number][] = [
  [/^mon(day)?$/, 1],
  [/^tue(s|sday)?$/, 2],
  [/^wed(s|nesday)?$/, 3],
  [/^thu(r|rs|rsday)?$/, 4],
  [/^fri(day)?$/, 5],
  [/^sat(urday)?$/, 6],
  [/^sun(day)?$/, 7],
];

export const WEEKDAY =
  'mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:rsday|rs|r)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?';

/** 1 = Monday ... 7 = Sunday. */
export function weekdayNumber(word: string): number {
  const lower = word.toLowerCase();
  return WEEKDAY_WORDS.find(([pattern]) => pattern.test(lower))?.[1] ?? 0;
}

export const RRULE_DAYS = ['', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
export const SHORT_DAYS = ['', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

const MONTH_WORDS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export const MONTH =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';

/** 1-12. */
export function monthNumber(word: string): number {
  return MONTH_WORDS.indexOf(word.toLowerCase().slice(0, 3)) + 1;
}

const COUNTS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

export const COUNT = `\\d{1,3}|${Object.keys(COUNTS).join('|')}`;

export function countNumber(word: string): number {
  const lower = word.toLowerCase();
  return COUNTS[lower] ?? Number(lower);
}

const ORDINALS: Record<string, number> = {
  first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5, last: -1,
};

export const ORDINAL = Object.keys(ORDINALS).join('|');

export function ordinalNumber(word: string): number {
  return ORDINALS[word.toLowerCase()];
}
