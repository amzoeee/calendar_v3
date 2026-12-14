import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const { activityOf, collectLogLines, isLogLine, isMarker, markerDayOffset, markerTime, mergeRepeats, repeatRuns, sameTime } = createRequire(
  import.meta.url
)(
  './log-lines.js'
);

const msg = (content, authorId = 'me', createdAt = 't') => ({ content, authorId, createdAt, fromBot: authorId === 'bot' });

describe('isMarker', () => {
  it.each(['---', '———', '─── done', '  ----- Yesterday at 9:00 PM -----'])('%s is a marker', (line) => {
    expect(isMarker(line)).toBe(true);
  });

  it.each(['--', '930 study', 'a ---'])('%s is not', (line) => {
    expect(isMarker(line)).toBe(false);
  });
});

describe('markerTime', () => {
  it.each([
    ['---10am', '10am'],
    ['--- 10am', '10am'],
    ['---  10 AM', '10am'],
    ['———1030', '1030'],
    ['--- 10:30pm ', '10:30pm'],
  ])('%s starts at %s', (line, time) => {
    expect(markerTime(line)).toBe(time);
    expect(isMarker(line)).toBe(true);
  });

  it.each(['---', '--- Yesterday at 9:00 PM ---', '--- 10am study', '---2400', '10am ---'])('%s has no time', (line) => {
    expect(markerTime(line)).toBeNull();
  });
});

describe('markerDayOffset', () => {
  it('is the same day once the time has come round', () => {
    expect(markerDayOffset('---10am', 14 * 60)).toBe(0);
    expect(markerDayOffset('---10', 9 * 60)).toBe(-1);
    expect(markerDayOffset('---10', 23 * 60)).toBe(0);
  });

  it('is the day before for a time still to come', () => {
    expect(markerDayOffset('---1130pm', 60)).toBe(-1);
  });

  it('is 0 for a plain marker', () => {
    expect(markerDayOffset('---', 60)).toBe(0);
  });
});

describe('isLogLine', () => {
  it.each(['930 study', '10:30 am breakfast', '1430 lunch', '0 sleep'])('%s', (line) => {
    expect(isLogLine(line)).toBe(true);
  });

  it.each(['study 930', '2400 nope', '930', 'hello'])('rejects %s', (line) => {
    expect(isLogLine(line)).toBe(false);
  });
});

describe('collectLogLines', () => {
  it('reads newest-first messages back to the last marker, chronologically', () => {
    const result = collectLogLines(
      [msg('1100 work\n1200 lunch', 'me', 't3'), msg('1000 study', 'me', 't2'), msg('---', 'bot', 't1'), msg('900 old')],
      'me'
    );
    expect(result.lines).toEqual(['1000 study', '1100 work', '1200 lunch']);
    expect(result.markerFound).toBe(true);
    expect(result.startAt).toBe('t1');
    expect(result.markerMessage.createdAt).toBe('t1');
    expect(result.latest.line).toBe('1200 lunch');
    expect(result.sources.map((m) => m.createdAt)).toEqual(['t2', 't3', 't3']);
  });

  it('only takes the given author’s lines', () => {
    const result = collectLogLines([msg('1000 mine'), msg('1100 theirs', 'them'), msg('---', 'me'), msg('900 old')], 'me');
    expect(result.lines).toEqual(['1000 mine']);
  });

  it('reads past someone else’s marker, timed or plain', () => {
    const result = collectLogLines(
      [msg('1100 mine'), msg('---10am', 'them', 't3'), msg('1000 earlier'), msg('---', 'them'), msg('---', 'bot', 't1'), msg('900 old')],
      'me'
    );
    expect(result.lines).toEqual(['1000 earlier', '1100 mine']);
    expect(result.marker).toBe('---');
    expect(result.startAt).toBe('t1');
  });

  it('stops at anyone’s marker for a null user', () => {
    const result = collectLogLines([msg('1000 a', 'x'), msg('---', 'y'), msg('900 b', 'x')], null);
    expect(result.lines).toEqual(['1000 a']);
  });

  it('returns the marker line it stopped at', () => {
    expect(collectLogLines([msg('1100 sleep'), msg(' ---10am ', 'me', 't1')], 'me').marker).toBe('---10am');
    expect(collectLogLines([msg('1100 sleep')], 'me').marker).toBeNull();
  });

  it('takes everyone’s lines for a null user and reports a missing marker', () => {
    const result = collectLogLines([msg('1000 a', 'x', 't2'), msg('900 b', 'y', 't1')], null);
    expect(result.lines).toEqual(['900 b', '1000 a']);
    expect(result.markerFound).toBe(false);
    expect(result.markerMessage).toBeNull();
    expect(result.startAt).toBe('t1');
  });
});

describe('collectLogLines with `time .`', () => {
  it('repeats the previous name, so merging joins them', () => {
    const result = collectLogLines([msg('415 .\n420 .'), msg('410 "research" and dm people'), msg('---')], 'me');
    expect(result.lines).toEqual(['410 "research" and dm people', '415 "research" and dm people', '420 "research" and dm people']);
    expect(mergeRepeats(result.lines)).toEqual(['420 "research" and dm people']);
    expect(result.latest.line).toBe('420 "research" and dm people');
    expect(result.unresolved).toBe(false);
  });

  it('keeps am/pm and only repeats the same author’s line', () => {
    const result = collectLogLines([msg('4:15 pm .', 'x'), msg('4:12pm theirs', 'y'), msg('410pm mine', 'x')], null);
    expect(result.lines).toEqual(['410pm mine', '4:12pm theirs', '4:15 pm mine']);
  });

  it('looks past the marker, without taking those lines', () => {
    const result = collectLogLines([msg('415 .'), msg('---', 'bot', 't1'), msg('412 other', 'them'), msg('410 study\n411 .')], 'me');
    expect(result.lines).toEqual(['415 study']);
    expect(result.startAt).toBe('t1');
    expect(result.unresolved).toBe(false);
  });

  it('says when the line to repeat is further back than it has read', () => {
    const result = collectLogLines([msg('415 .'), msg('---')], 'me');
    expect(result.lines).toEqual(['415 .']);
    expect(result.markerFound).toBe(true);
    expect(result.unresolved).toBe(true);
  });

  it('leaves a name that merely contains a dot alone', () => {
    expect(collectLogLines([msg('415 read ch. 3'), msg('410 a')], 'me').lines).toEqual(['410 a', '415 read ch. 3']);
  });
});

describe('collectLogLines with `time ^n`', () => {
  it('copies the name from n of your lines back, and `.` is `^1`', () => {
    const result = collectLogLines([msg('418 .\n420 ^2'), msg('410 research\n412 lunch')], 'me');
    expect(result.lines).toEqual(['410 research', '412 lunch', '418 lunch', '420 lunch']);
    const back3 = collectLogLines([msg('420 ^3'), msg('410 research\n412 lunch\n415 email')], 'me');
    expect(back3.lines.at(-1)).toBe('420 research');
  });

  it('counts only your own lines, and follows a reference to a reference', () => {
    const result = collectLogLines(
      [msg('430 ^2', 'x'), msg('425 theirs', 'y'), msg('420 .', 'x'), msg('415 email', 'x'), msg('410 research', 'x')],
      null,
    );
    expect(result.lines).toEqual(['410 research', '415 email', '420 email', '425 theirs', '430 email']);
  });

  it('reads as many lines above the marker as it needs, without taking them', () => {
    const result = collectLogLines(
      [msg('412 work\n415 ^3'), msg('---', 'bot', 't1'), msg('405 gym'), msg('400 reading\n402 ^1')],
      'me',
    );
    // 415's three back: 412 work, 405 gym, then 402, itself a copy of 400 reading.
    expect(result.lines).toEqual(['412 work', '415 reading']);
    expect(result.unresolved).toBe(false);
  });

  it('says when it points further back than it has read, and leaves it as written', () => {
    const result = collectLogLines([msg('412 work\n415 ^4'), msg('---'), msg('405 gym')], 'me');
    expect(result.lines).toEqual(['412 work', '415 ^4']);
    expect(result.unresolved).toBe(true);
  });

  it('keeps `^0`, a `^` in a longer name, and `$` in names as they are', () => {
    expect(collectLogLines([msg('415 ^0'), msg('410 a')], 'me').lines).toEqual(['410 a', '415 ^0']);
    expect(collectLogLines([msg('415 2^3 practice'), msg('410 a')], 'me').lines).toEqual(['410 a', '415 2^3 practice']);
    expect(collectLogLines([msg('415 .'), msg('410 save $$ & $&')], 'me').lines).toEqual(['410 save $$ & $&', '415 save $$ & $&']);
  });
});

describe('mergeRepeats', () => {
  it('keeps the last line of each run, since a line marks when it ended', () => {
    expect(mergeRepeats(['1400 study', '1500 Study', '1600 lunch', '1700 study'])).toEqual([
      '1500 Study',
      '1600 lunch',
      '1700 study',
    ]);
  });

  it('groups each run by index', () => {
    expect(repeatRuns(['1400 study', '1500 Study', '1600 lunch'])).toEqual([[0, 1], [2]]);
    expect(repeatRuns([])).toEqual([]);
  });

  it('reads the activity case-insensitively', () => {
    expect(activityOf('930 am Study  ')).toBe('study');
  });
});

describe('sameTime', () => {
  it('treats a bare 1-12 as either half of the day', () => {
    expect(sameTime('630 a', '1830 b')).toBe(true);
    expect(sameTime('630 a', '630 pm b')).toBe(true);
  });

  it('is false for different times', () => {
    expect(sameTime('630 am a', '1830 b')).toBe(false);
    expect(sameTime('1400 a', '1500 b')).toBe(false);
  });
});
