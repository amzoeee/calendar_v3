import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const {
  addFailureText,
  addedText,
  choiceName,
  isHomeChannel,
  listText,
  matchChoices,
  parseTypedCommand,
  doneChoices,
  uncompleteFailureText,
  splitTasks,
  taskLine,
  typedAddedText,
} = createRequire(import.meta.url)('./todos.js');

const task = (over = {}) => ({
  id: 1,
  number: 3,
  title: 'essay',
  priority: 0,
  due: null,
  overdue: false,
  repeat: null,
  board: null,
  isPublic: false,
  ...over,
});

describe('taskLine', () => {
  it('shows the number, priority, due, repeat and a non-default board', () => {
    expect(taskLine(task({ priority: 3, due: 'Fri 5pm', repeat: 'every fri', board: 'school' }))).toBe(
      '`3` **essay** !!! · Fri 5pm · every fri · ~school',
    );
    expect(taskLine(task({ priority: 2 }))).toBe('`3` essay !!');
    expect(taskLine(task({ priority: 1, due: 'ASAP' }))).toBe('`3` essay ! · **ASAP**');
  });

  it('keeps a plain task plain', () => {
    expect(taskLine(task())).toBe('`3` essay');
  });

  it('strikes through a task ticked off today, keeping its board', () => {
    expect(taskLine(task({ number: null, done: true, priority: 3, board: 'school' }))).toBe('-# ✓ ~~essay~~ · ~school');
  });

  it('marks a public task only when asked to', () => {
    expect(taskLine(task({ isPublic: true, due: 'Fri' }), { markPublic: true })).toBe('`3` essay · Fri · *public*');
    expect(taskLine(task({ isPublic: true, due: 'Fri' }))).toBe('`3` essay · Fri');
    expect(taskLine(task({ isPublic: false }), { markPublic: true })).toBe('`3` essay');
    expect(taskLine(task({ number: null, done: true, isPublic: true }), { markPublic: true })).toBe('-# ✓ ~~essay~~ · *public*');
  });

  it('marks an overdue deadline', () => {
    expect(taskLine(task({ due: 'Dec 3', overdue: true }))).toBe('`3` essay · **Dec 3, overdue**');
  });
});

describe('listText', () => {
  it('says when the list is empty', () => {
    expect(listText([], 'https://x')).toBe('**to-do**\nnothing on your list :>');
  });

  it('stays under Discord’s limit, counting what it left out', () => {
    const tasks = Array.from({ length: 200 }, (_, i) => task({ number: i + 1, title: `task number ${i + 1}` }));
    const text = listText(tasks, 'https://cal');
    expect(text.length).toBeLessThan(2000);
    expect(text).toMatch(/\.\.\.and \d+ more at https:\/\/cal\/tasks$/);
  });
});

describe('the two pinned lists', () => {
  const tasks = [
    task({ number: 1, title: 'essay', isPublic: true }),
    task({ number: 2, title: 'therapy' }),
    task({ number: 3, title: 'gym', isPublic: true, due: 'Fri' }),
    task({ number: null, title: 'laundry', done: true, isPublic: true }),
    task({ number: null, title: 'doctor', done: true }),
  ];

  it('shows only public tasks in the channel, unmarked, under whose list it is', () => {
    expect(listText(tasks, 'https://x', { channel: true, owner: 'kabir' })).toBe(
      ["**kabir's to-do**", '`1` essay', '`3` gym · Fri', '-# ✓ ~~laundry~~'].join('\n'),
    );
  });

  it('shows everything in the DM and /tdl, public ones marked, with a key', () => {
    expect(listText(tasks, 'https://x', { homeChannelId: '42' })).toBe(
      [
        '**to-do** · *public* tasks also show in <#42>',
        '`1` essay · *public*',
        '`2` therapy',
        '`3` gym · Fri · *public*',
        '-# ✓ ~~laundry~~ · *public*',
        '-# ✓ ~~doctor~~',
      ].join('\n'),
    );
  });

  it('leaves the key out when nothing is public, and says "public" with no home channel', () => {
    expect(listText([task()], 'https://x', { homeChannelId: '42' })).toBe('**to-do**\n`3` essay');
    expect(listText([task({ isPublic: true })], 'https://x')).toBe('**to-do** · *public* tasks also show in your home channel\n`3` essay · *public*');
  });

  it('says when the channel has nothing public', () => {
    expect(listText([task()], 'https://x', { channel: true, owner: 'kabir' })).toBe(
      "**kabir's to-do**\nnothing here yet :>",
    );
  });
});

describe('tdu', () => {
  it('shows the letter on a struck-through line', () => {
    expect(taskLine(task({ number: null, done: true, letter: 'b' }))).toBe('-# `b` ✓ ~~essay~~');
  });

  it('reads letters, or none for the latest', () => {
    expect(parseTypedCommand('tdu')).toEqual({ command: 'tdu', letters: [], invalid: [] });
    expect(parseTypedCommand('TDU a, C b a')).toEqual({ command: 'tdu', letters: ['a', 'c', 'b'], invalid: [] });
    expect(parseTypedCommand('tdu essay')).toEqual({ command: 'tdu', letters: [], invalid: ['essay'] });
  });

  it('offers only today’s ticked-off tasks', () => {
    const list = [task({ number: 1, title: 'essay' }), task({ id: 2, number: null, title: 'gym', done: true, letter: 'a' })];
    expect(doneChoices(list, '')).toEqual([{ name: 'a · gym', value: 'a' }]);
    expect(doneChoices(list, 'ess')).toEqual([]);
  });

  it('says why nothing was reopened', () => {
    expect(uncompleteFailureText({ error: 'no_letter' }, 'q')).toBe('nothing completed today is `q`');
    expect(uncompleteFailureText({ error: 'repeats', title: 'gym' }, null)).toMatch(/repeats/);
  });
});

describe('splitTasks', () => {
  it('splits on semicolons and drops empty pieces', () => {
    expect(splitTasks('essay fri; gym mon 7am ;; laundry;')).toEqual(['essay fri', 'gym mon 7am', 'laundry']);
    expect(splitTasks('just one')).toEqual(['just one']);
    expect(splitTasks(' ; ')).toEqual([]);
  });
});

describe('typed commands', () => {
  it('reads the command word in any case, then the rest', () => {
    expect(parseTypedCommand('tda essay fri 5pm !h #reading ~school')).toEqual({
      command: 'tda',
      text: 'essay fri 5pm !h #reading ~school',
    });
    expect(parseTypedCommand('Tda   essay\nfri')).toEqual({ command: 'tda', text: 'essay fri' });
    expect(parseTypedCommand('tdc 3')).toEqual({ command: 'tdc', numbers: [3], invalid: [] });
    expect(parseTypedCommand('  TDR 12 ')).toEqual({ command: 'tdr', numbers: [12], invalid: [] });
    expect(parseTypedCommand('tdpublic 4')).toEqual({ command: 'tdpublic', numbers: [4], invalid: [] });
    expect(parseTypedCommand('tdprivate 4')).toEqual({ command: 'tdprivate', numbers: [4], invalid: [] });
    expect(parseTypedCommand('tdl')).toEqual({ command: 'tdl' });
    expect(parseTypedCommand('LS')).toEqual({ command: 'tdl' });
    expect(parseTypedCommand('CL what is due\nthis week?')).toEqual({ command: 'cl', text: 'what is due\nthis week?' });
    expect(parseTypedCommand('cl')).toEqual({ command: 'cl', text: '' });
  });

  it('ignores ordinary chat', () => {
    for (const text of ['tdaessay', 'tdcs 3', 'hey tda essay', 'tdl is short for to-do list', '/tda essay', '', 'td 3', 'clean my room', 'cls', '/cl hi', 'ls is short for list', 'lsd']) {
      expect(parseTypedCommand(text)).toBeNull();
    }
  });

  it('hands back a missing or bad number, or an empty task, for the handler to explain', () => {
    expect(parseTypedCommand('tdc')).toEqual({ command: 'tdc', numbers: [], invalid: [] });
    expect(parseTypedCommand('tdc three')).toEqual({ command: 'tdc', numbers: [], invalid: [] });
    expect(parseTypedCommand('tdc 0')).toEqual({ command: 'tdc', numbers: [], invalid: ['0'] });
    expect(parseTypedCommand('tdc 3 4')).toEqual({ command: 'tdc', numbers: [3, 4], invalid: [] });
    expect(parseTypedCommand('tdr 3,4, 7 and 3;9')).toEqual({ command: 'tdr', numbers: [3, 4, 7, 9], invalid: [] });
    expect(parseTypedCommand('tdc 99999999999999999999')).toEqual({ command: 'tdc', numbers: [], invalid: ['99999999999999999999'] });
    expect(parseTypedCommand('tda')).toEqual({ command: 'tda', text: '' });
  });

  it("works only in the author's own home channel", () => {
    const linked = { ok: true, linked: true, homeChannelId: '42' };
    expect(isHomeChannel(linked, '42')).toBe(true);
    expect(isHomeChannel(linked, '43')).toBe(false);
    expect(isHomeChannel({ ...linked, homeChannelId: null }, '42')).toBe(false);
    expect(isHomeChannel({ ok: true, linked: false }, '42')).toBe(false);
    expect(isHomeChannel({ ok: false, status: 0 }, '42')).toBe(false);
  });

  it('says what date a typed tda read', () => {
    expect(typedAddedText({ number: 4, title: 'essay', due: 'Fri 5pm', repeat: null })).toBe(
      'added `4` **essay**, due Fri 5pm',
    );
    expect(typedAddedText({ number: 5, title: 'gym', due: 'Mon', repeat: 'every mon' })).toBe(
      'added `5` **gym**, due Mon, repeats every mon',
    );
  });

  it('points a typed tda without a title at the typed form', () => {
    expect(addFailureText({ error: 'no_title' }, 'tda')).toContain('like `tda essay fri`');
  });
});

describe('autocomplete', () => {
  it('never offers a task already ticked off today', () => {
    const list = [task({ number: 1, title: 'essay' }), task({ id: 2, number: null, title: 'essay draft', done: true })];
    expect(matchChoices(list, 'essay').map((c) => c.value)).toEqual([1]);
  });

  const tasks = [task({ number: 3, due: 'Fri' }), task({ number: 12, title: 'call mom' }), task({ number: 1, title: 'Laundry' })];

  it('names a choice like "3 · essay, Fri"', () => {
    expect(choiceName(tasks[0])).toBe('3 · essay, Fri');
    expect(choiceName(task({ title: 'x'.repeat(200) }))).toHaveLength(100);
  });

  it('matches a number prefix or words of the title', () => {
    expect(matchChoices(tasks, '1').map((c) => c.value)).toEqual([12, 1]);
    expect(matchChoices(tasks, 'LAUN').map((c) => c.value)).toEqual([1]);
    expect(matchChoices(tasks, '').map((c) => c.value)).toEqual([3, 12, 1]);
  });
});

describe('/tda replies', () => {
  it('lists what was read', () => {
    expect(
      addedText({
        number: 4,
        title: 'essay',
        board: 'School',
        tags: ['reading'],
        priority: 'high',
        due: 'Fri 5pm',
        repeat: 'every fri',
      }),
    ).toBe('added `4` **essay**\ndue Fri 5pm · repeats every fri · high priority · ~School · #reading');
  });

  it('names the boards and tags there are when one is unknown', () => {
    expect(addFailureText({ error: 'unknown_board', name: 'work', boards: ['My Tasks', 'School'] })).toBe(
      "you don't have a board called `~work`, yours are: ~My Tasks, ~School\nnothing was added",
    );
    expect(addFailureText({ error: 'unknown_tags', names: ['gym'], tags: [] })).toBe(
      "you don't have a tag called `#gym`, your task tags are: none yet\nnothing was added",
    );
  });

  it("says in a small line why Claude's reading wasn't used", () => {
    const fallback = { kind: 'usage_limit', reason: "your Claude plan's usage limit is reached, resets 3pm" };
    expect(addedText({ number: 1, title: 'essay', board: 'Inbox', tags: [], fallback })).toBe(
      "added `1` **essay**\n~Inbox\n-# read with the fixed rules: your Claude plan's usage limit is reached, resets 3pm",
    );
    expect(addFailureText({ error: 'no_title', fallback })).toMatch(/like `\/tda essay fri`\n-# read with the fixed rules: /);
    expect(addedText({ number: 1, title: 'essay', board: 'Inbox', tags: [], fallback: null })).toBe('added `1` **essay**\n~Inbox');
  });

  it('gives a typed tda the same line, with or without a date read', () => {
    const fallback = { kind: 'auth', reason: 'your Claude token stopped working' };
    expect(typedAddedText({ number: 2, title: 'swim', due: 'Fri', repeat: null, fallback })).toBe(
      'added `2` **swim**, due Fri\n-# read with the fixed rules: your Claude token stopped working',
    );
    expect(typedAddedText({ number: 3, title: 'swim', due: null, repeat: null, fallback })).toBe(
      'added `3` **swim**\n-# read with the fixed rules: your Claude token stopped working',
    );
    expect(addFailureText({ error: 'no_title', fallback }, 'tda')).toMatch(/like `tda essay fri`\n-# read with the fixed rules: /);
  });
});
