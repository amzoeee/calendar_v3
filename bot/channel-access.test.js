import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const { accessSummary, adminNote, diffSelection, failedLine, hideLine, overflowNote, seeLine, shorten, stillSeesLine } = createRequire(
  import.meta.url,
)('./channel-access.js');

describe('accessSummary', () => {
  it('says the channel is open when @everyone is not denied', () => {
    const text = accessSummary({ everyoneHidden: false, allowed: [], denied: [] });
    expect(text).toContain('@everyone can see this channel');
    expect(text).not.toContain('shared with:');
  });

  it('lists both lists when there is anything on them', () => {
    const text = accessSummary({
      everyoneHidden: true,
      allowed: ['<@1>', '<@2>'],
      denied: ['<@3>'],
    });
    expect(text).toContain('hidden from @everyone**');
    expect(text).toContain('shared with: <@1>, <@2>');
    expect(text).toContain('blocked: <@3>');
  });

  it('does not claim everyone can see it when the server hides channels by default', () => {
    const text = accessSummary({ everyoneHidden: false, everyoneSees: false, allowed: [], denied: [] });
    expect(text).toContain('anyone whose server role');
    expect(text).not.toContain('@everyone can see this channel');
  });

  it('notes the one discord rule that applies either way', () => {
    expect(accessSummary({ everyoneHidden: false, allowed: [], denied: [] })).toContain('admins can always see every channel');
  });
});

describe('diffSelection', () => {
  const who = { callerId: 'caller', botId: 'bot' };

  it('splits a replacement selection into additions and removals', () => {
    const { add, remove } = diffSelection(['a', 'b'], ['b', 'c'], who);
    expect(add).toEqual(['c']);
    expect(remove).toEqual(['a']);
  });

  it('treats an unchanged selection as no change', () => {
    const { add, remove } = diffSelection(['a'], ['a'], who);
    expect(add).toEqual([]);
    expect(remove).toEqual([]);
  });

  it('an empty selection clears the list', () => {
    const { add, remove } = diffSelection(['a', 'b'], [], who);
    expect(add).toEqual([]);
    expect(remove).toEqual(['a', 'b']);
  });

  it('leaves anything the picker never showed alone', () => {
    const { add, remove } = diffSelection(['a', 'b', 'c'], ['b'], { ...who, shownIds: ['a', 'b'] });
    expect(add).toEqual([]);
    expect(remove).toEqual(['a']);
  });

  it('only mentions the picker limit once a list passes it', () => {
    expect(overflowNote(25, 0)).toBe('');
    expect(overflowNote(0, 26)).toContain('only fits 25');
  });

  it('never adds or removes the caller or the bot, and reports them as skipped', () => {
    const { add, remove, skipped } = diffSelection([], ['caller', 'bot', 'x'], who);
    expect(add).toEqual(['x']);
    expect(remove).toEqual([]);
    expect(skipped).toEqual(['caller', 'bot']);
  });
});

describe('seeLine', () => {
  it('words an addition plainly', () => {
    expect(seeLine(['<@1>'], [])).toContain('shared with <@1>');
  });

  it('words a removal plainly', () => {
    expect(seeLine([], ['<@1>'])).toContain('removed <@1> from the shared list');
  });

  it('says so when nothing changed', () => {
    expect(seeLine([], [])).toContain('no change');
  });
});

describe('shorten', () => {
  it('stops a long list and counts the rest', () => {
    expect(shorten(['a', 'b'], 2)).toBe('a, b');
    expect(shorten(['a', 'b', 'c', 'd'], 2)).toBe('a, b and 2 more');
  });
});

describe('warnings', () => {
  it('are silent when there is nobody to warn about', () => {
    expect(failedLine([])).toBe('');
    expect(stillSeesLine([])).toBe('');
  });

  it('name who and what to try', () => {
    expect(failedLine(['<@1>'])).toMatch(/couldn't change <@1>.*Manage Permissions/s);
    expect(stillSeesLine(['<@1>'])).toMatch(/<@1> can still see it.*block/s);
  });
});

describe('hideLine', () => {
  it('reports hides and un-hides', () => {
    const text = hideLine(['<@1>'], ['<@2>']);
    expect(text).toContain('blocked <@1>');
    expect(text).toContain('unblocked <@2>');
  });

  it('explains why the caller and the bot were left off', () => {
    const text = hideLine([], [], 2);
    expect(text).toContain('lock yourself out');
    expect(text).toContain('/fetch');
  });

  it('says so when nothing changed', () => {
    expect(hideLine([], [])).toContain('no change');
  });
});

describe('adminNote', () => {
  it('is silent when no admins were picked', () => {
    expect(adminNote([])).toBe('');
  });

  it('matches the verb to how many admins were picked', () => {
    expect(adminNote(['**a**'])).toContain('**a** is a server admin');
    expect(adminNote(['**a**', '**b**'])).toContain('**a**, **b** are server admins');
  });

  it('points admins at muting, which only they can do', () => {
    expect(adminNote(['**a**'])).toContain('mute');
  });
});
