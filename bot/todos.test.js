import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const { addFailureText, addedText, choiceName, listText, matchChoices, pinText, taskLine } =
  createRequire(import.meta.url)('./todos.js');

const task = (over = {}) => ({
  id: 1,
  number: 3,
  title: 'essay',
  priority: 0,
  due: null,
  overdue: false,
  repeat: null,
  board: null,
  ...over,
});

describe('taskLine', () => {
  it('shows the number, priority, due, repeat and a non-default board', () => {
    expect(taskLine(task({ priority: 3, due: 'Fri 5pm', repeat: 'every fri', board: 'school' }))).toBe(
      '`3` 🔴 essay · Fri 5pm 🔁 · ~school',
    );
  });

  it('keeps a plain task plain', () => {
    expect(taskLine(task())).toBe('`3` essay');
  });

  it('strikes through a task ticked off today, keeping its board', () => {
    expect(taskLine(task({ number: null, done: true, priority: 3, board: 'school' }))).toBe('✓ ~~essay~~ · ~school');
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
});

describe('pinText', () => {
  it('says where the list is pinned', () => {
    expect(pinText(null)).toBe('off');
    expect(pinText({ channelId: '42', private: false })).toBe('in <#42>');
    expect(pinText({ channelId: '7', private: true })).toBe('in a DM with me');
  });
});
