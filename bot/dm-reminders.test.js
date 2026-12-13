import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const { digestText, eventText, outcomeLine, parseButtonId, reminderMessage, taskReminderText } = createRequire(
  import.meta.url,
)('./dm-reminders.js');

const task = { kind: 'task', userId: 1, discordUserId: '112', keys: ['k'], taskId: 9, occurrence: 'htzwr' };

describe('taskReminderText', () => {
  it('names the task, its number and deadline', () => {
    expect(taskReminderText({ ...task, reason: 'remind', title: 'essay', number: 3, parentTitle: null, due: 'Today 5pm' })).toBe(
      '⏰ `3` **essay**, due Today 5pm',
    );
    expect(taskReminderText({ ...task, reason: 'due', title: 'essay', number: 3, parentTitle: null, due: 'Today 5pm' })).toBe(
      '⏰ `3` **essay** is due now',
    );
  });

  it('names the parent of a subtask, which has no number', () => {
    expect(taskReminderText({ ...task, reason: 'remind', title: 'outline', number: null, parentTitle: 'essay', due: null })).toBe(
      '⏰ **outline** (in **essay**)',
    );
  });
});

describe('reminderMessage', () => {
  it('puts the three buttons on a task reminder, naming the person and occurrence', () => {
    const message = reminderMessage({ ...task, reason: 'due', title: 'x', number: 1, parentTitle: null, due: null }, 'https://t');
    const buttons = message.components[0].toJSON().components;
    expect(buttons.map((b) => b.label)).toEqual(['Complete', 'Snooze 1h', 'Tomorrow 9am']);
    expect(buttons.map((b) => parseButtonId(b.custom_id))).toEqual([
      { action: 'complete', taskId: 9, discordUserId: '112', occurrence: 'htzwr' },
      { action: 'snooze', taskId: 9, discordUserId: '112', occurrence: 'htzwr' },
      { action: 'tomorrow', taskId: 9, discordUserId: '112', occurrence: 'htzwr' },
    ]);
    expect(buttons.every((b) => b.custom_id.length <= 100)).toBe(true);
  });

  it('has no buttons on the others', () => {
    expect(reminderMessage({ kind: 'calendar_revoked' }, 'https://t').components).toEqual([]);
    expect(reminderMessage({ kind: 'calendar_revoked' }, 'https://t').content).toContain('https://t/settings');
    expect(reminderMessage({ kind: 'mystery' }, 'https://t')).toBeNull();
  });
});

describe('parseButtonId', () => {
  it('turns down anything malformed', () => {
    expect(parseButtonId('dm-reminder:delete:9:112:a')).toBeNull();
    expect(parseButtonId('dm-reminder:complete:nine:112:a')).toBeNull();
    expect(parseButtonId('dm-reminder:complete:9:112')).toBeNull();
  });
});

describe('eventText', () => {
  it('has the title, when, where and the link', () => {
    expect(
      eventText({ title: 'standup', startsIn: 'in 10 min', time: '10am–10:15am', location: 'Room 4', link: 'https://meet.google.com/abc' }),
    ).toBe('📅 **standup** in 10 min, 10am–10:15am\n📍 Room 4\n🔗 https://meet.google.com/abc');
    expect(eventText({ title: 'call', startsIn: 'in 5 min', time: '1pm–2pm', location: null, link: null })).toBe(
      '📅 **call** in 5 min, 1pm–2pm',
    );
  });
});

describe('digestText', () => {
  const item = (number, title) => ({ number, title, priority: 0, due: 'Dec 10', overdue: true, repeat: null, board: null, isPublic: false });

  it('lists the overdue tasks the way the pinned list does', () => {
    expect(digestText([item(2, 'taxes'), item(5, 'email')], 'https://t')).toBe(
      '**overdue** · 2 tasks\n`2` taxes · **Dec 10, overdue**\n`5` email · **Dec 10, overdue**',
    );
  });

  it('stops short of the message limit with a count', () => {
    const many = Array.from({ length: 80 }, (_, i) => item(i + 1, 'a fairly long task title to fill it up'));
    const text = digestText(many, 'https://t');
    expect(text.length).toBeLessThan(2000);
    expect(text).toMatch(/\.\.\.and \d+ more at https:\/\/t\/tasks$/);
  });
});

describe('outcomeLine', () => {
  it('says what the button did', () => {
    expect(outcomeLine({ action: 'complete', next: null })).toBe('✓ completed');
    expect(outcomeLine({ action: 'complete', next: 'Tomorrow 8am' })).toBe('✓ completed, the next one is due Tomorrow 8am 🔁');
    expect(outcomeLine({ action: 'snooze', until: '4:30pm' })).toBe('💤 snoozed until 4:30pm');
  });
});
