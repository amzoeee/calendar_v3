import type { SampleTag } from './sampleData';

// May 4 to December 19.
export const HISTORY_DAYS = 230;

/** Day index of the 1st of each month. */
export const HISTORY_MONTHS = [
  { label: 'Jun', day: 28 },
  { label: 'Jul', day: 58 },
  { label: 'Aug', day: 89 },
  { label: 'Sep', day: 120 },
  { label: 'Oct', day: 150 },
  { label: 'Nov', day: 181 },
  { label: 'Dec', day: 211 },
];

export interface HistoryBlock {
  day: number;
  start: number;
  end: number;
  tag: SampleTag;
}

/** Repeatable, so the chart is the same on every load. */
function noise(day: number, salt: number): number {
  const v = Math.sin((day + 1) * 127.1 + salt * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

const toQuarterHour = (h: number) => Math.round(h * 4) / 4;

function historyDay(day: number): HistoryBlock[] {
  const weekday = (day + 1) % 7;
  const weekend = weekday === 0 || weekday === 6;
  const summer = day > 45 && day < 118;
  const n = (salt: number) => noise(day, salt);
  const blocks: HistoryBlock[] = [];
  const add = (start: number, end: number, tag: SampleTag) => {
    const [from, to] = [toQuarterHour(start), toQuarterHour(end)];
    if (to > from) blocks.push({ day, start: from, end: to, tag });
  };

  const wake = toQuarterHour(summer || weekend ? 8.5 + n(1) * 2 : 6.75);
  add(summer ? n(2) * 1.5 : 0, wake, 'sleep');
  add(wake + 0.25, wake + 0.75, 'everyday');

  if (summer || weekend) {
    const morning = wake + 1.25;
    add(morning, morning + 1.5 + n(4) * 2, !summer ? 'homework' : n(5) > 0.45 ? 'robotics' : 'free time');
    add(14.5, 15.5 + n(6), n(7) > 0.3 ? 'exercise' : 'free time');
    add(16.25, 16.75 + n(8), n(9) > 0.5 ? 'everyday' : 'free time');
  } else {
    add(8, 15, 'school');
    if (weekday % 2) add(15.5, 17 + n(3), 'robotics');
    else add(15.75, 16.5 + n(3), 'exercise');
  }

  add(18, 18.75 + n(10) * 0.5, 'everyday');
  add(19.5, 20.5 + n(11) * 1.5, summer || n(12) > 0.82 ? 'free time' : 'homework');
  add((summer ? 23.75 : 22.5) + n(13) * 0.75, 24, 'sleep');
  return blocks;
}

export const SAMPLE_HISTORY = Array.from({ length: HISTORY_DAYS }, (_, day) => historyDay(day)).flat();
