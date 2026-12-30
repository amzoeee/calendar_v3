import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const { accessSummary, adminNote, diffSelection, hideLine, randomRoleName, roleLine, seeLine } = createRequire(
  import.meta.url,
)('./channel-access.js');

describe('accessSummary', () => {
  it('says the channel is open when @everyone is not denied', () => {
    const text = accessSummary({ everyoneHidden: false, allowed: [], denied: [] });
    expect(text).toContain('public** — everyone in the server can see it');
    expect(text).not.toContain('shared with:');
  });

  it('lists both lists when there is anything on them', () => {
    const text = accessSummary({
      everyoneHidden: true,
      allowed: ['<@1>', '<@2>'],
      denied: ['<@3>'],
    });
    expect(text).toContain('private**');
    expect(text).toContain('shared with: <@1>, <@2>');
    expect(text).toContain('blocked: <@3>');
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

  it('never adds or removes the caller or the bot, and reports them as skipped', () => {
    const { add, remove, skipped } = diffSelection([], ['caller', 'bot', 'x'], who);
    expect(add).toEqual(['x']);
    expect(remove).toEqual([]);
    expect(skipped).toEqual(['caller', 'bot']);
  });
});

describe('seeLine', () => {
  it('credits the viewer role when there is one', () => {
    expect(seeLine(['<@1>'], [], 'log crew')).toContain('**log crew** role');
    expect(seeLine(['<@1>'], [], null)).not.toContain('role');
  });

  it('words a removal plainly', () => {
    expect(seeLine([], ['<@1>'])).toContain('removed <@1> from the shared list');
  });

  it('says so when nothing changed', () => {
    expect(seeLine([], [])).toContain('no change');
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

describe('randomRoleName', () => {
  it('spans 000000000 through 999999999, always nine digits', () => {
    expect(randomRoleName(() => 0)).toBe('000000000');
    expect(randomRoleName(() => 0.000000042)).toBe('000000042');
    expect(randomRoleName(() => 0.5)).toBe('500000000');
    expect(randomRoleName(() => 0.999999999)).toBe('999999999');
  });

  it('uses Math.random by default and stays in range', () => {
    for (let i = 0; i < 50; i++) {
      expect(randomRoleName()).toMatch(/^\d{9}$/);
    }
  });
});

describe('roleLine', () => {
  it('explains an auto-created role and how to rename it', () => {
    const text = roleLine('auto', '407138256');
    expect(text).toContain('**407138256**');
    expect(text).toContain('random name');
    expect(text).toContain('role-name');
  });

  it('shows a rename as old → new, or says the name already matches', () => {
    expect(roleLine('renamed', 'new crew', 'old crew')).toContain('**old crew** → **new crew**');
    expect(roleLine('renamed', 'log crew', 'log crew')).toContain('already called **log crew**');
  });

  it('asks for a hand when several roles could be the viewer role', () => {
    const text = roleLine('ambiguous', 'log crew', '**a**, **b**');
    expect(text).toContain('**a**, **b**');
    expect(text).toContain("can't tell which");
  });
});
