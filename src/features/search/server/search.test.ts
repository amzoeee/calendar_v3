import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.DATABASE_PATH = ':memory:';
});

const { db } = await import('@/db');
const { applyMigrations } = await import('@/db/migrate');
const { events, tags, users } = await import('@/db/schema');
const { searchCalendar } = await import('./search');

let userId: number;

beforeAll(() => {
  applyMigrations();
  const addUser = (username: string) => db.insert(users).values({ username, passwordHash: 'x' }).returning().get().id;
  userId = addUser('kabir');
  const other = addUser('someone');

  const parent = db.insert(tags).values({ userId, name: 'productivity', color: '#111111', orderIndex: 0 }).returning().get();
  db.insert(tags)
    .values([
      { userId, name: 'robotics', color: '#222222', orderIndex: 1, parentId: parent.id },
      { userId, name: 'robot wars', color: '#333333', orderIndex: 2 },
    ])
    .run();

  const event = (day: string, title: string, tag: string | null, extra = {}) => ({
    userId,
    title,
    description: '',
    tag,
    startDatetime: `2026-12-${day} 10:00:00`,
    endDatetime: `2026-12-${day} 11:00:00`,
    ...extra,
  });
  db.insert(events)
    .values([
      event('01', 'Robotics build', 'robotics'),
      event('02', 'Wired the arm', 'robotics'),
      event('03', 'Scholarship forms', 'productivity', { description: 'Used the robotics essay' }),
      event('04', 'Robotics import', 'robotics', { isPending: 1 }),
      event('05', 'Robotics, not mine', 'robotics', { userId: other }),
    ])
    .run();
});

const search = async (text: string, tagName: string | null = null) => {
  const page = await searchCalendar(userId, { text, tagName, offset: 0 });
  return { titles: page.events.map((e) => e.title), tags: page.tags.map((t) => [t.name, t.count]) };
};

describe('searchCalendar', () => {
  it('matches titles and notes, and offers the tag instead of matching by it', async () => {
    expect(await search('robotics')).toEqual({
      titles: ['Scholarship forms', 'Robotics build'],
      tags: [['robotics', 2]],
    });
  });

  it('lists a tag’s events, subtags included', async () => {
    expect((await search('', 'robotics')).titles).toEqual(['Wired the arm', 'Robotics build']);
    expect((await search('', 'productivity')).titles).toHaveLength(3);
    expect((await search('product')).tags).toEqual([['productivity', 3]]);
  });

  it('narrows a tag by text, without offering tags again', async () => {
    expect(await search('robotics', 'robotics')).toEqual({ titles: ['Robotics build'], tags: [] });
  });

  it('leaves out tags no event uses, and finds nothing for an unknown tag', async () => {
    expect((await search('robot')).tags).toEqual([['robotics', 2]]);
    expect((await search('', 'nope')).titles).toEqual([]);
  });
});
