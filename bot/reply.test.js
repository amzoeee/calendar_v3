import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const { boundaryText, capWarning, eventSources, profileText, stageText } = createRequire(import.meta.url)('./reply.js');

describe('stageText', () => {
  it('sends a timed marker along with the lines', () => {
    expect(stageText('--- 10am', ['11am sleep'])).toBe('--- 10am\n11am sleep');
  });

  it('leaves a plain marker out', () => {
    expect(stageText('---', ['11am sleep'])).toBe('11am sleep');
    expect(stageText(null, ['11am sleep'])).toBe('11am sleep');
  });
});

describe('boundaryText', () => {
  it('names the start time of a timed marker', () => {
    expect(boundaryText('---10am', 5)).toBe('since the last `---`, starting at 10am');
    expect(boundaryText('---', 5)).toBe('since the last `---`');
    expect(boundaryText(null, 5)).toBe('from the last 5 messages');
  });
});

describe('capWarning', () => {
  it('says nothing once a marker is found', () => {
    expect(capWarning(true, true, 100, true)).toBe('');
  });

  it('warns about the cap only when the scan hit it', () => {
    expect(capWarning(false, true, 5000)).toContain('5000-message lookback limit');
    expect(capWarning(false, false, 300)).toBe('');
  });

  it('says a stopped scan was cancelled manually', () => {
    expect(capWarning(false, false, 2000, true)).toContain('cancelled manually after 2000 messages');
  });
});

describe('profileText', () => {
  const status = {
    username: 'test',
    timeZone: 'America/New_York',
    postMarker: true,
    reminders: { log: { minutes: 90, channelId: '42' }, fetch: null },
  };

  it('lists the account, zone, reminders and marker', () => {
    expect(profileText(status, 'tester')).toBe(
      [
        'trackurtime account: **test**',
        'discord username: **tester**',
        'timezone: **America/New_York**',
        'remind-log: every 1h 30m in <#42>',
        'remind-fetch: off',
        '`---` after approving: on',
        'pinned to-do list: off',
      ].join('\n'),
    );
  });

  it('says when a reminder only pings once', () => {
    const once = { ...status, reminders: { log: null, fetch: { minutes: 600, channelId: '7', persistent: false } } };
    expect(profileText(once, 'tester')).toContain('remind-fetch: once after 10h in <#7>');
  });

  it('says where the to-do list is pinned', () => {
    expect(profileText({ ...status, todoPin: { channelId: '9', private: false } }, 'tester')).toContain(
      'pinned to-do list: in <#9>',
    );
  });

  it('says when the link has no timezone', () => {
    expect(profileText({ ...status, timeZone: null }, 'tester')).toContain('timezone: none on this link');
  });
});

describe('eventSources', () => {
  const lines = ['1000 a', '1100 b', '1200 a', '1300 c'];
  const sources = [['m1'], ['m2'], ['m3', 'm4'], ['m5']];

  it('pairs events with their lines, past ones the app skipped', () => {
    expect(eventSources([{ line: '1100 b' }, { line: '1300 c' }], lines, sources)).toEqual([['m2'], ['m5']]);
  });

  it('matches repeated lines in order and leaves unknown ones unlinked', () => {
    expect(eventSources([{ line: '1200 a' }, { line: 'nope' }, { line: '1300 c' }], lines, sources)).toEqual([
      ['m3', 'm4'],
      [],
      ['m5'],
    ]);
  });
});
