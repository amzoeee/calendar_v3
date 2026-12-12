import { describe, expect, it } from 'vitest';
import { describeRrule, parseTaskText, resolveNames } from '.';

const LA = 'America/Los_Angeles';
// Saturday 2026-12-12, 10:00 in Los Angeles.
const SAT_10AM = Date.parse('2026-12-12T18:00:00Z');
// Friday 2026-12-18, 10:00 in Los Angeles.
const FRI_10AM = Date.parse('2026-12-18T18:00:00Z');
// Monday 2026-12-14, 10:00 in Los Angeles.
const MON_10AM = Date.parse('2026-12-14T18:00:00Z');

const parse = (text: string, now = SAT_10AM, timeZone = LA) => parseTaskText(text, { now, timeZone });
const due = (text: string, now = SAT_10AM, timeZone = LA) => {
  const r = parse(text, now, timeZone);
  return r.due ? `${r.due.date}${r.due.time ? ` ${r.due.time}` : ''}` : null;
};

describe('dates', () => {
  it.each([
    ['essay tod', '2026-12-12'],
    ['essay today', '2026-12-12'],
    ['essay tom', '2026-12-13'],
    ['essay tomorrow', '2026-12-13'],
    ['essay fri', '2026-12-18'],
    ['essay friday', '2026-12-18'],
    ['essay sat', '2026-12-12'],
    ['essay fri 5pm', '2026-12-18 17:00'],
    ['essay fri at 5:30pm', '2026-12-18 17:30'],
    ['essay 5pm fri', '2026-12-18 17:00'],
    ['essay tom at noon', '2026-12-13 12:00'],
    ['essay tom morning', '2026-12-13 09:00'],
    ['essay fri evening', '2026-12-18 19:00'],
    ['essay next week', '2026-12-14'],
    ['essay this weekend', '2026-12-12'],
    ['essay next weekend', '2026-12-19'],
    ['essay in 3 days', '2026-12-15'],
    ['essay in 2 weeks', '2026-12-26'],
    ['essay in a month', '2027-01-12'],
    ['essay in 2 hours', '2026-12-12 12:00'],
    ['essay end of month', '2026-12-31'],
    ['essay mid jan', '2027-01-15'],
    ['essay jan 27', '2027-01-27'],
    ['essay january 27th', '2027-01-27'],
    ['essay 27 jan', '2027-01-27'],
    ['essay 12/20', '2026-12-20'],
    ['essay dec 3', '2027-12-03'],
    ['essay dec 12', '2026-12-12'],
    ['essay jan 27 3pm', '2027-01-27 15:00'],
    ['essay in the evening', '2026-12-12 19:00'],
    ['essay this evening', '2026-12-12 19:00'],
    ['essay tonight', '2026-12-12 22:00'],
    ['essay 5pm', '2026-12-12 17:00'],
    ['essay 9am', '2026-12-13 09:00'],
    ['essay at 17:30', '2026-12-12 17:30'],
  ])('%s -> %s', (text, expected) => {
    expect(due(text)).toBe(expected);
    expect(parse(text).title).toBe('essay');
  });

  it('reads "at 5" as the afternoon', () => {
    expect(due('call at 5')).toBe('2026-12-12 17:00');
    expect(due('call at 9')).toBe('2026-12-13 09:00');
  });

  it('reads a bare weekday as today when today is that day', () => {
    expect(due('essay fri', FRI_10AM)).toBe('2026-12-18');
  });

  it('reads "next fri" as the Friday of next week, as Todoist does', () => {
    expect(due('essay next fri', SAT_10AM)).toBe('2026-12-18');
    expect(due('essay next fri', FRI_10AM)).toBe('2026-12-25');
    // Monday: "next tue" skips tomorrow.
    expect(due('essay next tue', MON_10AM)).toBe('2026-12-22');
  });

  it('removes the date words wherever they are', () => {
    expect(parse('fri essay').title).toBe('essay');
    expect(parse('call mom friday').title).toBe('call mom');
    expect(parse('call mom on friday about xmas').title).toBe('call mom about xmas');
    expect(parse('essay due fri').title).toBe('essay');
    expect(parse('finish draft by jan 27').title).toBe('finish draft');
  });

  it('takes only the first date', () => {
    const r = parse('move fri meeting to mon');
    expect(r.due).toEqual({ date: '2026-12-18', time: null });
    expect(r.title).toBe('move meeting to mon');
  });

  it('reads asap', () => {
    const r = parse('fix the sink asap');
    expect(r).toMatchObject({ title: 'fix the sink', asap: true, due: null, dateText: 'asap' });
  });

  it('keeps the words it read for the reply', () => {
    expect(parse('essay fri 5pm !h').dateText).toBe('fri 5pm');
  });
});

describe('false positives', () => {
  it.each([
    'monthly report',
    'weekly review notes',
    'daily standup prep',
    'evening walk',
    'morning pages',
    'call Tom',
    'SAT prep',
    'buy 3 apples',
    'problem set #3',
    'read 1/2 the book',
    'every time it rains',
  ])('%s stays a title', (text) => {
    const r = parse(text);
    expect(r.due).toBeNull();
    expect(r.rrule).toBeNull();
    expect(r.title).toBe(text);
  });

  it('reads a repeat word at the very end', () => {
    expect(parse('pay rent monthly')).toMatchObject({ title: 'pay rent', rrule: 'FREQ=MONTHLY;INTERVAL=1' });
  });

  it('leaves quoted words alone and drops the quotes', () => {
    expect(parse('"call mom friday" fri')).toMatchObject({
      title: 'call mom friday',
      due: { date: '2026-12-18', time: null },
    });
    expect(parse('watch “Friday Night Lights”')).toMatchObject({ title: 'watch Friday Night Lights', due: null });
  });
});

describe('the @ marker', () => {
  it('counts whatever else is in the text', () => {
    expect(parse('move jan 27 meeting @fri 5pm')).toMatchObject({
      title: 'move jan 27 meeting',
      due: { date: '2026-12-18', time: '17:00' },
      dateText: 'fri 5pm',
    });
  });

  it('overrides the acronym and name guesses', () => {
    expect(due('prep @SAT')).toBe('2026-12-12');
    expect(due('ping @Tom')).toBe('2026-12-13');
    expect(due('walk @evening')).toBe('2026-12-12 19:00');
    expect(parse('walk @evening').title).toBe('walk');
  });

  it('leaves an @ that names no date, like an email address', () => {
    expect(parse('email bob@example.com').title).toBe('email bob@example.com');
    expect(parse('ask @sam').title).toBe('ask @sam');
  });
});

describe('repeats', () => {
  it.each([
    ['every mon', 'FREQ=WEEKLY;INTERVAL=1', '2026-12-14', 'every mon'],
    ['every monday 9am', 'FREQ=WEEKLY;INTERVAL=1', '2026-12-14 09:00', 'every mon'],
    ['every other tue', 'FREQ=WEEKLY;INTERVAL=2', '2026-12-22', 'every other tue'],
    ['every other tue starting mar 3', 'FREQ=WEEKLY;INTERVAL=2', '2027-03-09', 'every other tue'],
    ['every 2 weeks', 'FREQ=WEEKLY;INTERVAL=2', '2026-12-12', 'every other sat'],
    ['every 3 days', 'FREQ=DAILY;INTERVAL=3', '2026-12-12', 'every 3 days'],
    ['daily', 'FREQ=DAILY;INTERVAL=1', '2026-12-12', 'every day'],
    ['every day', 'FREQ=DAILY;INTERVAL=1', '2026-12-12', 'every day'],
    ['every day 9am', 'FREQ=DAILY;INTERVAL=1', '2026-12-13 09:00', 'every day'],
    ['every weekday', 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR', '2026-12-14', 'every weekday'],
    ['every mon, wed 7pm', 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE', '2026-12-14 19:00', 'every mon, wed'],
    ['every tue and thu', 'FREQ=WEEKLY;INTERVAL=1;BYDAY=TU,TH', '2026-12-15', 'every tue, thu'],
    ['every 3rd friday', 'FREQ=MONTHLY;INTERVAL=1;BYDAY=3FR', '2026-12-18', 'every 3rd fri'],
    ['every last fri', 'FREQ=MONTHLY;INTERVAL=1;BYDAY=-1FR', '2026-12-25', 'every last fri'],
    ['every 1st mon', 'FREQ=MONTHLY;INTERVAL=1;BYDAY=1MO', '2027-01-04', 'every 1st mon'],
    ['every 15th', 'FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=15', '2026-12-15', 'every 15th'],
    ['every month', 'FREQ=MONTHLY;INTERVAL=1', '2026-12-12', 'every month'],
    ['every quarter', 'FREQ=MONTHLY;INTERVAL=3', '2026-12-12', 'every quarter'],
    ['every jan 27', 'FREQ=YEARLY;INTERVAL=1', '2027-01-27', 'every jan 27'],
    ['every year', 'FREQ=YEARLY;INTERVAL=1', '2026-12-12', 'every dec 12'],
    ['ev fri', 'FREQ=WEEKLY;INTERVAL=1', '2026-12-18', 'every fri'],
    ['every 2 weeks starting jan 5 10am', 'FREQ=WEEKLY;INTERVAL=2', '2027-01-05 10:00', 'every other tue'],
  ])('%s', (text, rrule, first, label) => {
    const r = parse(`water plants ${text}`);
    expect(r.title).toBe('water plants');
    expect(r.rrule).toBe(rrule);
    expect(due(`water plants ${text}`)).toBe(first);
    expect(r.repeatLabel).toBe(label);
  });

  it('starts a time that has passed today tomorrow', () => {
    expect(due('stretch every day 9am')).toBe('2026-12-13 09:00');
    expect(due('stretch every day 11am')).toBe('2026-12-12 11:00');
  });
});

describe('tokens', () => {
  it('reads board, tags and priority anywhere', () => {
    expect(parse('!h essay ~school fri #reading #english')).toMatchObject({
      title: 'essay',
      board: 'school',
      tags: ['reading', 'english'],
      priority: 3,
    });
    expect(parse('essay !m').priority).toBe(2);
    expect(parse('essay !low').priority).toBe(1);
  });

  it('leaves an unknown ! alone', () => {
    expect(parse('wow!! essay !x').title).toBe('wow!! essay !x');
  });
});

describe('timezones near midnight', () => {
  // 07:30 UTC on Sunday the 13th: still Saturday 23:30 in Los Angeles.
  const NEAR_MIDNIGHT = Date.parse('2026-12-13T07:30:00Z');

  it('reads today and tomorrow on the writer’s own calendar', () => {
    expect(due('x tod', NEAR_MIDNIGHT, LA)).toBe('2026-12-12');
    expect(due('x tom', NEAR_MIDNIGHT, LA)).toBe('2026-12-13');
    expect(due('x tod', NEAR_MIDNIGHT, 'Asia/Tokyo')).toBe('2026-12-13');
    expect(due('x tom', NEAR_MIDNIGHT, 'Asia/Tokyo')).toBe('2026-12-14');
  });

  it('rolls a time that has passed to tomorrow', () => {
    expect(due('x 11pm', NEAR_MIDNIGHT, LA)).toBe('2026-12-13 23:00');
    expect(due('x 11:45pm', NEAR_MIDNIGHT, LA)).toBe('2026-12-12 23:45');
  });

  it('counts "in 2 hours" across midnight', () => {
    expect(due('x in 2 hours', NEAR_MIDNIGHT, LA)).toBe('2026-12-13 01:30');
  });
});

describe('Not a date', () => {
  it('keeps the date words in the title', () => {
    const r = parseTaskText('call mom friday !h #family', { now: SAT_10AM, timeZone: LA, dates: false });
    expect(r).toMatchObject({ title: 'call mom friday', due: null, rrule: null, priority: 3, tags: ['family'] });
  });
});

describe('resolveNames', () => {
  const boards = [{ id: 1, name: 'My Tasks' }, { id: 2, name: 'School' }];
  const tags = [{ id: 7, name: 'reading' }, { id: 8, name: 'Deep Work' }];

  it('matches ignoring case, spaces and punctuation', () => {
    const r = resolveNames({ board: 'mytasks', tags: ['READING', 'deep-work'] }, boards, tags);
    expect(r.board?.id).toBe(1);
    expect(r.tags.map((t) => t.id)).toEqual([7, 8]);
    expect(r.unknownBoard).toBeNull();
    expect(r.unknownTags).toEqual([]);
  });

  it('reports names it doesn’t know', () => {
    const r = resolveNames({ board: 'work', tags: ['reading', 'gym'] }, boards, tags);
    expect(r.unknownBoard).toBe('work');
    expect(r.unknownTags).toEqual(['gym']);
  });
});

describe('describeRrule', () => {
  it('words the rules the app can make', () => {
    expect(describeRrule('FREQ=WEEKLY;INTERVAL=1')).toBe('every week');
    expect(describeRrule('FREQ=WEEKLY;INTERVAL=2', '2026-12-18')).toBe('every other fri');
    expect(describeRrule('FREQ=MONTHLY;INTERVAL=6')).toBe('every 6 months');
    expect(describeRrule('FREQ=HOURLY')).toBeNull();
  });
});
