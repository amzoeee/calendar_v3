import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeGoogle } from '@/features/google-calendar/fake-google';

// What the bot gets handed, against a real (in-memory) database built from
// the migrations and a fake Google: which reminders are due, that each goes
// out once, the digest, calendar events, a revoked connection, and the
// buttons.

const config = vi.hoisted(() => {
  const c = {
    clientId: '1234-test.apps.googleusercontent.com',
    clientSecret: 'GOCSPX-test-secret',
    redirectUri: 'http://localhost:3000/api/google-calendar/callback',
  };
  process.env.DATABASE_PATH = ':memory:';
  process.env.ENCRYPTION_KEY = 'd'.repeat(64);
  process.env.GOOGLE_CLIENT_ID = c.clientId;
  process.env.GOOGLE_CLIENT_SECRET = c.clientSecret;
  process.env.GOOGLE_REDIRECT_URI = c.redirectUri;
  return c;
});

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const { db } = await import('@/db');
const { applyMigrations } = await import('@/db/migrate');
const schema = await import('@/db/schema');
const { eq } = await import('drizzle-orm');
const google = await import('@/features/google-calendar/google');
const connection = await import('@/features/google-calendar/server/connection');
const { collectDmReminders, releaseDmReminders } = await import('./server/collect');
const { updateDmReminderSettings } = await import('./server/settings');
const { dropFeed } = await import('./server/calendar-feed');
const { actOnReminder } = await import('./server/task-actions');
const { occurrenceTag } = await import('./schedule');
const { dateToServerDbString } = await import('@/lib/timezone');

const { tasks, taskBoards, users, discordLinks, dmRemindersSent, dmReminderSettings, googleCalendarConnections } = schema;

// 9am Pacific, Sunday Dec 13 2026.
const NOW = new Date('2026-12-13T17:00:00Z');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
const pacific = (d: Date) => dateToServerDbString(d);

let alice: number;
let bob: number;
let aliceBoard: number;
let bobBoard: number;

function addTask(userId: number, boardId: number, fields: Partial<typeof tasks.$inferInsert>) {
  return db
    .insert(tasks)
    .values({ userId, boardId, orderIndex: 0, title: 'task', ...fields })
    .returning()
    .get().id;
}

const kinds = (list: { kind: string }[]) => list.map((r) => r.kind);

beforeAll(() => {
  applyMigrations();
  alice = db.insert(users).values({ username: 'alice', passwordHash: 'x' }).returning().get().id;
  bob = db.insert(users).values({ username: 'bob', passwordHash: 'x' }).returning().get().id;
  aliceBoard = db.insert(taskBoards).values({ userId: alice, name: 'Mine', orderIndex: 0, isDefault: 1 }).returning().get().id;
  bobBoard = db.insert(taskBoards).values({ userId: bob, name: 'Mine', orderIndex: 0, isDefault: 1 }).returning().get().id;
  db.insert(discordLinks)
    .values([
      { discordUserId: '111', discordUsername: 'alice-old', userId: alice, timeZone: 'America/New_York' },
      // The most recent link gets the DMs.
      { discordUserId: '112', discordUsername: 'alice', userId: alice, timeZone: 'America/Los_Angeles' },
      { discordUserId: '222', discordUsername: 'bob', userId: bob, timeZone: 'Asia/Tokyo' },
    ])
    .run();
});

beforeEach(() => {
  db.delete(dmRemindersSent).run();
  db.delete(dmReminderSettings).run();
  db.delete(schema.taskCompletions).run();
  db.delete(tasks).run();
  // Calendar and digest off unless a test turns them on, so each test sees only its own kind.
  for (const userId of [alice, bob]) {
    db.insert(dmReminderSettings).values({ userId, calendarLeadMinutes: null, overdueDigest: 0 }).run();
  }
});

describe('task reminders', () => {
  it('DMs an arrived reminder once, to the latest link, with the deadline', async () => {
    const id = addTask(alice, aliceBoard, {
      title: 'essay',
      number: 3,
      remindAt: pacific(minutes(-10)),
      dueDatetime: pacific(minutes(120)),
      dueHasTime: 1,
    });
    const first = await collectDmReminders(NOW);
    expect(first).toEqual([
      expect.objectContaining({
        kind: 'task',
        taskId: id,
        reason: 'remind',
        discordUserId: '112',
        title: 'essay',
        number: 3,
        due: 'Today 11am',
        parentTitle: null,
      }),
    ]);
    // The next poll, and one after a restart (nothing in memory), send nothing.
    expect(await collectDmReminders(minutes(0.5))).toEqual([]);
    expect(await collectDmReminders(minutes(5))).toEqual([]);
  });

  it('sends the deadline when it arrives too, as its own DM', async () => {
    addTask(alice, aliceBoard, { title: 'call', remindAt: pacific(minutes(-30)), dueDatetime: pacific(minutes(-1)), dueHasTime: 1 });
    // A poll before the deadline sent the reminder.
    expect((await collectDmReminders(minutes(-15))).map((r) => r.kind === 'task' && r.reason)).toEqual(['remind']);
    expect((await collectDmReminders(NOW)).map((r) => r.kind === 'task' && r.reason)).toEqual(['due']);
    expect(await collectDmReminders(minutes(1))).toEqual([]);
  });

  it('sends one DM when the reminder and deadline land together', async () => {
    const at = pacific(minutes(-2));
    addTask(alice, aliceBoard, { title: 'meds', remindAt: at, dueDatetime: at, dueHasTime: 1 });
    const sent = await collectDmReminders(NOW);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ reason: 'due', keys: [expect.stringContaining(':remind:'), expect.stringContaining(':due:')] });
    expect(await collectDmReminders(minutes(1))).toEqual([]);
  });

  it('skips reminders more than an hour late', async () => {
    addTask(alice, aliceBoard, { title: 'stale', remindAt: pacific(minutes(-61)) });
    addTask(alice, aliceBoard, { title: 'stale deadline', dueDatetime: pacific(minutes(-90)), dueHasTime: 1 });
    expect(await collectDmReminders(NOW)).toEqual([]);
  });

  it("covers subtasks, skips completed tasks and date-only deadlines, and keeps to each person's own", async () => {
    const parent = addTask(alice, aliceBoard, { title: 'essay', number: 1 });
    addTask(alice, aliceBoard, { title: 'outline', parentId: parent, depth: 1, remindAt: pacific(minutes(-5)) });
    addTask(alice, aliceBoard, { title: 'done', remindAt: pacific(minutes(-5)), completedAt: pacific(minutes(-1)) });
    addTask(alice, aliceBoard, { title: 'dated', dueDatetime: pacific(minutes(-5)), dueHasTime: 0 });
    addTask(bob, bobBoard, { title: 'bob thing', remindAt: pacific(minutes(-5)) });
    const sent = await collectDmReminders(NOW);
    expect(sent.map((r) => r.kind === 'task' && [r.title, r.parentTitle, r.discordUserId])).toEqual([
      ['outline', 'essay', '112'],
      ['bob thing', null, '222'],
    ]);
  });

  it('sends nothing to someone who switched task reminders off', async () => {
    await updateDmReminderSettings(alice, { taskReminders: false });
    addTask(alice, aliceBoard, { title: 'quiet', remindAt: pacific(minutes(-5)) });
    expect(await collectDmReminders(NOW)).toEqual([]);
  });

  it('retries a DM the bot handed back', async () => {
    addTask(alice, aliceBoard, { title: 'retry', remindAt: pacific(minutes(-5)) });
    const [first] = await collectDmReminders(NOW);
    releaseDmReminders([{ userId: first.userId, keys: first.keys }]);
    expect(kinds(await collectDmReminders(minutes(0.5)))).toEqual(['task']);
    expect(await collectDmReminders(minutes(1))).toEqual([]);
  });
});

describe('buttons', () => {
  it('completes the task, subtasks too', async () => {
    const id = addTask(alice, aliceBoard, { title: 'essay', dueDatetime: pacific(minutes(-1)), dueHasTime: 1 });
    const sub = addTask(alice, aliceBoard, { title: 'outline', parentId: id, depth: 1 });
    const result = await actOnReminder(alice, 'America/Los_Angeles', id, 'complete', occurrenceTag(pacific(minutes(-1))), NOW);
    expect(result).toEqual({ ok: true, action: 'complete', title: 'essay', next: null });
    const done = db.select().from(tasks).all().filter((t) => t.completedAt);
    expect(done.map((t) => t.id).sort()).toEqual([id, sub].sort());
    expect(await actOnReminder(alice, 'America/Los_Angeles', id, 'complete', null, NOW)).toEqual({ ok: false, error: 'already_done' });
  });

  it("rolls a repeat on, and an old DM's button can't complete the next one", async () => {
    const due = '2026-12-13 08:00:00';
    const id = addTask(alice, aliceBoard, { title: 'gym', dueDatetime: due, dueHasTime: 1, rrule: 'FREQ=DAILY' });
    const tag = occurrenceTag(due);
    const result = await actOnReminder(alice, 'America/Los_Angeles', id, 'complete', tag, NOW);
    expect(result).toMatchObject({ ok: true, next: 'Tomorrow 8am' });
    expect(db.select().from(tasks).where(eq(tasks.id, id)).get()!.dueDatetime).toBe('2026-12-14 08:00:00');
    expect(await actOnReminder(alice, 'America/Los_Angeles', id, 'complete', tag, NOW)).toEqual({ ok: false, error: 'moved' });
  });

  it('snoozes the reminder an hour or to 9am tomorrow, leaving the deadline', async () => {
    const due = pacific(minutes(-1));
    const id = addTask(alice, aliceBoard, { title: 'call', dueDatetime: due, dueHasTime: 1 });
    const row = () => db.select().from(tasks).where(eq(tasks.id, id)).get()!;
    expect(await actOnReminder(alice, 'America/Los_Angeles', id, 'snooze', occurrenceTag(due), NOW)).toEqual({
      ok: true,
      action: 'snooze',
      title: 'call',
      until: '10am',
    });
    expect(row()).toMatchObject({ remindAt: '2026-12-13 10:00:00', dueDatetime: due, completedAt: null });
    // Bob's link is in Tokyo: 2am Dec 14 there, so tomorrow 9am is Dec 15 JST, 4pm Dec 14 Pacific.
    expect(await actOnReminder(alice, 'Asia/Tokyo', id, 'tomorrow', occurrenceTag(due), NOW)).toMatchObject({ until: 'Tomorrow 9am' });
    expect(row().remindAt).toBe('2026-12-14 16:00:00');
    // The snoozed reminder comes round as a new DM at its time.
    await collectDmReminders(NOW); // the deadline's own DM
    expect((await collectDmReminders(new Date('2026-12-15T00:00:30Z'))).map((r) => r.kind === 'task' && r.reason)).toEqual(['remind']);
  });

  it("refuses another person's task", async () => {
    const id = addTask(bob, bobBoard, { title: 'bob thing' });
    expect(await actOnReminder(alice, 'America/Los_Angeles', id, 'complete', null, NOW)).toEqual({ ok: false, error: 'not_found' });
  });
});

describe('overdue digest', () => {
  beforeEach(async () => {
    await updateDmReminderSettings(alice, { overdueDigest: true });
    await updateDmReminderSettings(bob, { overdueDigest: true });
  });

  it('lists overdue tasks with their numbers at 9 in the morning, once', async () => {
    addTask(alice, aliceBoard, { title: 'taxes', number: 2, dueDatetime: '2026-12-10 23:59:00' });
    addTask(alice, aliceBoard, { title: 'later', number: 1, dueDatetime: '2027-01-10 23:59:00' });
    // Alice is in Pacific, so 9:05am there; Bob is in Tokyo, 2:05am.
    const sent = await collectDmReminders(minutes(5));
    expect(sent).toEqual([
      expect.objectContaining({
        kind: 'digest',
        discordUserId: '112',
        tasks: [expect.objectContaining({ number: 2, title: 'taxes', overdue: true })],
      }),
    ]);
    expect(await collectDmReminders(minutes(30))).toEqual([]);
  });

  it('sends nothing outside 9:00-9:59, and nothing when nothing is overdue', async () => {
    await updateDmReminderSettings(alice, { taskReminders: false });
    addTask(bob, bobBoard, { title: 'late', number: 1, dueDatetime: '2026-12-01 23:59:00' });
    expect(await collectDmReminders(minutes(-1))).toEqual([]);
    expect(await collectDmReminders(minutes(60))).toEqual([]);
    // Alice has nothing overdue at 9:10; a task falling overdue later that morning doesn't start one.
    expect(await collectDmReminders(minutes(10))).toEqual([]);
    addTask(alice, aliceBoard, { title: 'fell overdue', number: 4, dueDatetime: pacific(minutes(15)), dueHasTime: 1 });
    expect(await collectDmReminders(minutes(40))).toEqual([]);
    // Bob's morning: 9am in Tokyo is midnight UTC.
    expect(kinds(await collectDmReminders(new Date('2026-12-14T00:01:00Z')))).toEqual(['digest']);
  });

  it('stays off when switched off', async () => {
    await updateDmReminderSettings(alice, { overdueDigest: false });
    addTask(alice, aliceBoard, { title: 'taxes', number: 2, dueDatetime: '2026-12-10 23:59:00' });
    expect(await collectDmReminders(minutes(5))).toEqual([]);
  });
});

describe('calendar events', () => {
  let fake: InstanceType<typeof FakeGoogle>;

  beforeEach(async () => {
    fake = new FakeGoogle({ ...config, accountEmail: 'alice@gmail.com' });
    vi.stubGlobal('fetch', fake.fetch);
    db.delete(googleCalendarConnections).run();
    const tokens = await google.exchangeCode(config, fake.issueCode([google.CALENDAR_SCOPE]));
    await connection.saveGoogleCalendarConnection(alice, tokens.refreshToken!, 'alice@gmail.com');
    await updateDmReminderSettings(alice, { calendarLeadMinutes: 10 });
    dropFeed(alice);
  });

  /** A poll, a moment for the background Google fetch to land, and another poll. */
  async function pollTwice(at: Date) {
    const first = await collectDmReminders(at);
    await new Promise((resolve) => setTimeout(resolve, 50));
    return [...first, ...(await collectDmReminders(at))];
  }

  const iso = (d: Date) => ({ dateTime: d.toISOString() });

  it('DMs an event the lead time before it starts, once, with where and the Meet link', async () => {
    fake.addEvent({ summary: 'standup', start: iso(minutes(8)), end: iso(minutes(23)), location: 'Room 4', hangoutLink: 'https://meet.google.com/abc' });
    fake.addEvent({ summary: 'lunch', start: iso(minutes(40)), end: iso(minutes(90)) });
    fake.addEvent({ summary: 'holiday', start: { date: '2026-12-13' }, end: { date: '2026-12-14' } });
    fake.addEvent({
      summary: 'declined',
      start: iso(minutes(5)),
      end: iso(minutes(20)),
      attendees: [{ email: 'alice@gmail.com', self: true, responseStatus: 'declined' }],
    });
    const sent = await pollTwice(NOW);
    expect(sent).toEqual([
      expect.objectContaining({
        kind: 'event',
        discordUserId: '112',
        title: 'standup',
        startsIn: 'in 8 min',
        time: '9:08am–9:23am',
        location: 'Room 4',
        link: 'https://meet.google.com/abc',
      }),
    ]);
    expect(await collectDmReminders(minutes(1))).toEqual([]);
    // Lunch comes into range 10 minutes out, from the events already fetched.
    expect((await collectDmReminders(minutes(31))).map((r) => r.kind === 'event' && r.title)).toEqual(['lunch']);
  });

  it('asks Google at most every few minutes', async () => {
    await pollTwice(NOW);
    for (let s = 1; s < 8; s++) await collectDmReminders(new Date(NOW.getTime() + s * 30_000));
    const lists = () => fake.requests.filter((r) => r.endsWith('/events')).length;
    expect(lists()).toBe(1);
    await pollTwice(minutes(6));
    expect(lists()).toBe(2);
  });

  it('follows the lead time, and sends nothing with it off', async () => {
    fake.addEvent({ summary: 'review', start: iso(minutes(25)), end: iso(minutes(55)) });
    expect(await pollTwice(NOW)).toEqual([]);
    await updateDmReminderSettings(alice, { calendarLeadMinutes: 30 });
    expect((await pollTwice(NOW)).map((r) => r.kind === 'event' && r.startsIn)).toEqual(['in 25 min']);
    await updateDmReminderSettings(alice, { calendarLeadMinutes: null });
    fake.addEvent({ summary: 'soon', start: iso(minutes(3)), end: iso(minutes(30)) });
    expect(await pollTwice(NOW)).toEqual([]);
  });

  it('says once when Google drops the connection, then stops asking', async () => {
    await pollTwice(NOW);
    fake.revokeAllGrants();
    // Past the refresh interval, the cached access token is refused and so is the refresh.
    const later = minutes(6);
    const sent = await pollTwice(later);
    const third = await collectDmReminders(minutes(7));
    expect([...sent, ...third].map((r) => r.kind)).toEqual(['calendar_revoked']);
    expect(db.select().from(googleCalendarConnections).all()).toEqual([]);
    const asked = fake.requests.length;
    await pollTwice(minutes(20));
    expect(fake.requests.length).toBe(asked);
  });
});
