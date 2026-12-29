// Made-up data for the previews on the home page.

export const TAG_COLORS = {
  sleep: '#975D98',
  school: '#9E7C0C',
  homework: '#27AE60',
  robotics: '#2980B9',
  exercise: '#529013',
  everyday: '#8E44AD',
  'free time': '#D35400',
} as const;

export type SampleTag = keyof typeof TAG_COLORS;

/** Start and end are hours after midnight. */
export interface SampleEvent {
  start: number;
  end: number;
  title: string;
  tag: SampleTag;
}

export interface SampleDay {
  weekday: string;
  date: number;
  events: SampleEvent[];
}

const event = (start: number, end: number, title: string, tag: SampleTag): SampleEvent => ({ start, end, title, tag });

export const SAMPLE_WEEK: SampleDay[] = [
  {
    weekday: 'Sun',
    date: 13,
    events: [
      event(0, 9, 'Sleep', 'sleep'),
      event(9.5, 10, 'Breakfast', 'everyday'),
      event(11, 13.5, 'Chem lab report', 'homework'),
      event(14.5, 15.75, 'Run', 'exercise'),
      event(16.5, 17.75, 'Groceries', 'everyday'),
      event(18, 19, 'Dinner', 'everyday'),
      event(19.5, 21.5, 'Movie', 'free time'),
      event(22.75, 24, 'Sleep', 'sleep'),
    ],
  },
  {
    weekday: 'Mon',
    date: 14,
    events: [
      event(0, 6.75, 'Sleep', 'sleep'),
      event(7, 7.5, 'Breakfast', 'everyday'),
      event(8, 15, 'School', 'school'),
      event(15.5, 17.5, 'Robotics', 'robotics'),
      event(18, 18.75, 'Dinner', 'everyday'),
      event(19.25, 21.25, 'Calc problem set', 'homework'),
      event(23, 24, 'Sleep', 'sleep'),
    ],
  },
  {
    weekday: 'Tue',
    date: 15,
    events: [
      event(0, 6.75, 'Sleep', 'sleep'),
      event(7, 7.5, 'Breakfast', 'everyday'),
      event(8, 15, 'School', 'school'),
      event(15.75, 16.75, 'Gym', 'exercise'),
      event(17, 18, 'Reading', 'free time'),
      event(18, 19, 'Dinner', 'everyday'),
      event(19.5, 21.5, 'History essay', 'homework'),
      event(22.5, 24, 'Sleep', 'sleep'),
    ],
  },
  {
    weekday: 'Wed',
    date: 16,
    events: [
      event(0, 6.75, 'Sleep', 'sleep'),
      event(7, 7.5, 'Breakfast', 'everyday'),
      event(8, 15, 'School', 'school'),
      event(15.5, 18, 'Robotics', 'robotics'),
      event(18.25, 19, 'Dinner', 'everyday'),
      event(19.25, 20.75, 'Calc problem set', 'homework'),
      event(23, 24, 'Sleep', 'sleep'),
    ],
  },
  {
    weekday: 'Thu',
    date: 17,
    events: [
      event(0, 7, 'Sleep', 'sleep'),
      event(7, 7.5, 'Breakfast', 'everyday'),
      event(8, 15, 'School', 'school'),
      event(15.75, 17, 'Run', 'exercise'),
      event(18, 18.75, 'Dinner', 'everyday'),
      event(19, 21.75, 'History essay', 'homework'),
      event(22.75, 24, 'Sleep', 'sleep'),
    ],
  },
  {
    weekday: 'Fri',
    date: 18,
    events: [
      event(0, 6.75, 'Sleep', 'sleep'),
      event(7, 7.5, 'Breakfast', 'everyday'),
      event(8, 15, 'School', 'school'),
      event(15.5, 17.5, 'Robotics', 'robotics'),
      event(18, 19.25, 'Dinner out', 'everyday'),
      event(19.5, 22, 'Games', 'free time'),
    ],
  },
  {
    weekday: 'Sat',
    date: 19,
    events: [
      event(0.25, 9.25, 'Sleep', 'sleep'),
      event(9.75, 10.5, 'Breakfast', 'everyday'),
      event(11, 13, 'Robotics', 'robotics'),
      event(14, 15.25, 'Gym', 'exercise'),
      event(15.75, 18, 'Calc problem set', 'homework'),
      event(18.25, 19.25, 'Dinner', 'everyday'),
      event(20, 21.75, 'Movie', 'free time'),
      event(23, 24, 'Sleep', 'sleep'),
    ],
  },
];

export const SAMPLE_LOG: { line: string; title: string; time: string; tag: SampleTag }[] = [
  { line: '7am Sleep', title: 'Sleep', time: '11pm – 7am', tag: 'sleep' },
  { line: '730 Breakfast', title: 'Breakfast', time: '7 – 7:30am', tag: 'everyday' },
  { line: '3pm School', title: 'School', time: '7:30am – 3pm', tag: 'school' },
  { line: '530 Robotics', title: 'Robotics', time: '3 – 5:30pm', tag: 'robotics' },
  { line: '615 Dinner', title: 'Dinner', time: '5:30 – 6:15pm', tag: 'everyday' },
  { line: '9 Chem lab report', title: 'Chem lab report', time: '6:15 – 9pm', tag: 'homework' },
];
