import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const { boundaryText, capWarning, claudeAnswerParts, claudeFailureText, claudeOffText, eventSources, profileText, splitAnswer, stageText } = createRequire(
  import.meta.url,
)('./reply.js');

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
        'home channel: none, run `/link` in a server channel to set it',
        'to-do list in our DM: not posted yet',
      ].join('\n'),
    );
  });

  it('says when a reminder only pings once', () => {
    const once = { ...status, reminders: { log: null, fetch: { minutes: 600, channelId: '7', persistent: false } } };
    expect(profileText(once, 'tester')).toContain('remind-fetch: once after 10h in <#7>');
  });

  it('shows the home channel and both lists', () => {
    const pins = { channel: { channelId: '9', messageId: '1' }, channelError: null, dmMessageId: '2' };
    expect(profileText({ ...status, homeChannelId: '9', todoPins: pins }, 'tester')).toContain(
      ['home channel: <#9>', 'to-do list there: public tasks', 'to-do list in our DM: every task'].join('\n'),
    );
  });

  it('says why the channel list is missing', () => {
    const pins = { channel: null, channelError: "i'm missing Pin Messages", dmMessageId: '2' };
    expect(profileText({ ...status, homeChannelId: '9', todoPins: pins }, 'tester')).toContain(
      "to-do list there: not pinned, i'm missing Pin Messages",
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

describe('/claude replies', () => {
  it('says how to set Claude up, or that it is switched off', () => {
    const setup = claudeOffText('no_token', 'https://t.example');
    expect(setup).toContain('`claude setup-token`');
    expect(setup).toContain('https://t.example/settings#claude');
    expect(claudeOffText('off', 'https://t.example')).toMatch(/^Claude is switched off for you/);
  });

  it('passes the reason through', () => {
    expect(claudeFailureText({ reason: "your Claude plan's usage limit is reached, resets 3pm" })).toBe(
      "your Claude plan's usage limit is reached, resets 3pm :(",
    );
  });

  it('splits a long answer at line breaks under the limit', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `${i} ${'x'.repeat(90)}`);
    const parts = splitAnswer(lines.join('\n'), 1000);
    expect(parts.every((p) => p.length <= 1000)).toBe(true);
    expect(parts.join('\n')).toBe(lines.join('\n'));
    expect(splitAnswer('short')).toEqual(['short']);
    // One long line still gets cut.
    expect(splitAnswer('y'.repeat(2500)).map((p) => p.length)).toEqual([2000, 500]);
  });
});

describe('claudeAnswerParts', () => {
  it('is the answer, with a small first line when a follow-up started a new conversation', () => {
    expect(claudeAnswerParts({ answer: 'done', fresh: null })).toEqual(['done']);
    expect(claudeAnswerParts({ answer: 'done', fresh: 'expired' })).toEqual([
      '-# started a new conversation, the last one was over 30 minutes ago\ndone',
    ]);
    expect(claudeAnswerParts({ answer: 'done', fresh: 'private' })[0]).toMatch(/^-# started a new conversation, the last one was private\n/);
    expect(claudeAnswerParts({ answer: 'done', fresh: 'gone' })[0]).toMatch(/^-# started a new conversation, the last one couldn't be picked back up\n/);
  });
});
