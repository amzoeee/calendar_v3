import { describe, expect, it } from 'vitest';
import type { GoogleEvent } from '@/features/google-calendar/google';
import { dateToServerDbString, pacificDbStringToDate } from '@/lib/timezone';
import {
  arrivedTaskReminders,
  digestDayDue,
  eventsToRemind,
  eventTimeLabel,
  momentLabel,
  occurrenceTag,
  reasonToSend,
  snoozedRemindAt,
  startsIn,
} from './schedule';

const at = (iso: string) => Date.parse(iso);
/** A Pacific wall-clock string, the way task times are stored. */
const pacific = (iso: string) => dateToServerDbString(new Date(iso));

describe('arrivedTaskReminders', () => {
  const now = at('2026-12-13T17:00:00Z'); // 9am Pacific

  it('picks reminders and timed deadlines that have arrived', () => {
    const rows = [
      { id: 1, remindAt: pacific('2026-12-13T16:30:00Z'), dueDatetime: pacific('2026-12-13T20:00:00Z'), dueHasTime: 1 },
      { id: 2, remindAt: null, dueDatetime: pacific('2026-12-13T16:59:00Z'), dueHasTime: 1 },
      { id: 3, remindAt: pacific('2026-12-13T17:01:00Z'), dueDatetime: null, dueHasTime: 0 },
    ];
    expect(arrivedTaskReminders(rows, now)).toEqual([
      { taskId: 1, moments: [{ reason: 'remind', key: 'task:1:remind:2026-12-13 08:30:00' }] },
      { taskId: 2, moments: [{ reason: 'due', key: 'task:2:due:2026-12-13 08:59:00' }] },
    ]);
  });

  it('ignores date-only deadlines, which have no moment to remind at', () => {
    const rows = [{ id: 4, remindAt: null, dueDatetime: '2026-12-12 23:59:00', dueHasTime: 0 }];
    expect(arrivedTaskReminders(rows, at('2026-12-13T08:00:00Z'))).toEqual([]);
  });

  it('skips anything more than an hour late, and sends one exactly an hour late', () => {
    const rows = [
      { id: 5, remindAt: pacific('2026-12-13T15:59:00Z'), dueDatetime: null, dueHasTime: 0 },
      { id: 6, remindAt: pacific('2026-12-13T16:00:00Z'), dueDatetime: null, dueHasTime: 0 },
    ];
    expect(arrivedTaskReminders(rows, now).map((c) => c.taskId)).toEqual([6]);
  });

  it('lists both moments when a reminder "at the deadline" lands with it', () => {
    const due = pacific('2026-12-13T17:00:00Z');
    const [candidate] = arrivedTaskReminders([{ id: 7, remindAt: due, dueDatetime: due, dueHasTime: 1 }], now);
    expect(candidate.moments.map((m) => m.reason)).toEqual(['remind', 'due']);
  });

  it('keys by the time, so a snoozed reminder or the next repeat is a new reminder', () => {
    const first = arrivedTaskReminders([{ id: 8, remindAt: pacific('2026-12-13T16:50:00Z'), dueDatetime: null, dueHasTime: 0 }], now);
    const snoozed = arrivedTaskReminders(
      [{ id: 8, remindAt: pacific('2026-12-13T17:50:00Z'), dueDatetime: null, dueHasTime: 0 }],
      at('2026-12-13T17:50:00Z'),
    );
    expect(first[0].moments[0].key).not.toBe(snoozed[0].moments[0].key);
  });
});

describe('reasonToSend', () => {
  it('sends one DM per task, the deadline winning, and none when nothing is new', () => {
    expect(reasonToSend(['remind', 'due'])).toBe('due');
    expect(reasonToSend(['remind'])).toBe('remind');
    expect(reasonToSend([])).toBeNull();
  });
});

describe('snoozedRemindAt', () => {
  it('moves an hour on, to the next whole minute', () => {
    expect(snoozedRemindAt('snooze', at('2026-12-13T17:00:20Z'), 'Asia/Tokyo')).toBe('2026-12-13 10:01:00');
    expect(snoozedRemindAt('snooze', at('2026-12-13T17:00:00Z'), 'Asia/Tokyo')).toBe('2026-12-13 10:00:00');
  });

  it("is 9am tomorrow on the person's own calendar", () => {
    // 11pm Dec 13 in New York is 8pm Pacific; tomorrow 9am there is 6am Pacific.
    expect(snoozedRemindAt('tomorrow', at('2026-12-14T04:00:00Z'), 'America/New_York')).toBe('2026-12-14 06:00:00');
    // The same instant is already Dec 14 in Tokyo, so "tomorrow" is Dec 15
    // there: 9am JST is 4pm Pacific on the 14th.
    expect(snoozedRemindAt('tomorrow', at('2026-12-14T04:00:00Z'), 'Asia/Tokyo')).toBe('2026-12-14 16:00:00');
    // And in Pacific itself, late evening rolls to the next morning.
    expect(snoozedRemindAt('tomorrow', at('2026-12-14T07:30:00Z'), 'America/Los_Angeles')).toBe('2026-12-14 09:00:00');
  });

  it('holds 9am across a clock change', () => {
    // Saturday Mar 7 2026, 10pm in New York; clocks spring forward that night.
    const remindAt = snoozedRemindAt('tomorrow', at('2026-03-08T03:00:00Z'), 'America/New_York');
    expect(new Date(pacificDbStringToDate(remindAt)).toISOString()).toBe('2026-03-08T13:00:00.000Z');
  });
});

describe('momentLabel', () => {
  it('says the time today, and the day otherwise', () => {
    const now = at('2026-12-13T17:00:00Z');
    expect(momentLabel(at('2026-12-13T18:30:00Z'), now, 'America/Los_Angeles')).toBe('10:30am');
    expect(momentLabel(at('2026-12-14T17:00:00Z'), now, 'America/Los_Angeles')).toBe('Tomorrow 9am');
  });
});

describe('occurrenceTag', () => {
  it('changes with the deadline and is "0" without one', () => {
    expect(occurrenceTag(null)).toBe('0');
    expect(occurrenceTag('2026-12-13 17:00:00')).not.toBe(occurrenceTag('2026-12-14 17:00:00'));
    expect(occurrenceTag('2026-12-13 17:00:00')).toMatch(/^[0-9a-z]+$/);
  });
});

describe('eventsToRemind', () => {
  const now = at('2026-12-13T17:52:00Z');
  const event = (id: string, start: string, end: string, extra: Partial<GoogleEvent> = {}): GoogleEvent => ({
    id,
    summary: id,
    start: { dateTime: start },
    end: { dateTime: end },
    ...extra,
  });

  it('reminds within the lead time before the start, not earlier and not once started', () => {
    const events = [
      event('soon', '2026-12-13T18:00:00Z', '2026-12-13T18:30:00Z'), // 8 min away
      event('edge', '2026-12-13T18:02:00Z', '2026-12-13T18:30:00Z'), // exactly 10 min
      event('later', '2026-12-13T18:03:00Z', '2026-12-13T18:30:00Z'), // 11 min
      event('started', '2026-12-13T17:50:00Z', '2026-12-13T18:30:00Z'),
    ];
    expect(eventsToRemind(events, now, 10).map((e) => e.title)).toEqual(['soon', 'edge']);
    expect(eventsToRemind(events, now, 5).map((e) => e.title)).toEqual([]);
    expect(eventsToRemind(events, now, 15).map((e) => e.title)).toEqual(['soon', 'edge', 'later']);
  });

  it('skips all-day, cancelled, declined and working-location events', () => {
    const events: GoogleEvent[] = [
      { id: 'allday', summary: 'holiday', start: { date: '2026-12-13' }, end: { date: '2026-12-14' } },
      event('cancelled', '2026-12-13T18:00:00Z', '2026-12-13T18:30:00Z', { status: 'cancelled' }),
      event('declined', '2026-12-13T18:00:00Z', '2026-12-13T18:30:00Z', {
        attendees: [{ email: 'a@x.com', self: true, responseStatus: 'declined' }, { email: 'b@x.com', responseStatus: 'accepted' }],
      }),
      event('office', '2026-12-13T18:00:00Z', '2026-12-13T18:30:00Z', { eventType: 'workingLocation' }),
      event('someone else declined', '2026-12-13T18:00:00Z', '2026-12-13T18:30:00Z', {
        attendees: [{ email: 'a@x.com', self: true, responseStatus: 'accepted' }, { email: 'b@x.com', responseStatus: 'declined' }],
      }),
    ];
    expect(eventsToRemind(events, now, 10).map((e) => e.title)).toEqual(['someone else declined']);
  });

  it('carries the location and a video link, and keys by start so a moved event is new', () => {
    const [meet] = eventsToRemind(
      [event('standup', '2026-12-13T18:00:00Z', '2026-12-13T18:15:00Z', { location: ' Room 4 ', hangoutLink: 'https://meet.google.com/abc-defg-hij' })],
      now,
      10,
    );
    expect(meet).toMatchObject({ location: 'Room 4', link: 'https://meet.google.com/abc-defg-hij', key: 'event:standup:2026-12-13T18:00:00.000Z' });
    const [zoom] = eventsToRemind(
      [
        event('zoom', '2026-12-13T18:00:00-08:00', '2026-12-13T18:15:00-08:00', {
          conferenceData: { entryPoints: [{ entryPointType: 'phone', uri: 'tel:+1' }, { entryPointType: 'video', uri: 'https://zoom.us/j/1' }] },
        }),
      ],
      at('2026-12-14T01:55:00Z'),
      10,
    );
    expect(zoom).toMatchObject({ link: 'https://zoom.us/j/1', location: null, key: 'event:zoom:2026-12-14T02:00:00.000Z' });
  });
});

describe('event labels', () => {
  it('says how soon and when', () => {
    expect(startsIn(at('2026-12-13T18:00:00Z'), at('2026-12-13T17:50:00Z'))).toBe('in 10 min');
    expect(startsIn(at('2026-12-13T18:00:00Z'), at('2026-12-13T17:59:40Z'))).toBe('now');
    expect(startsIn(at('2026-12-13T18:00:00Z'), at('2026-12-13T17:00:00Z'))).toBe('in 1 hr');
    expect(eventTimeLabel(at('2026-12-13T18:00:00Z'), at('2026-12-13T18:30:00Z'), 'America/New_York')).toBe('1pm–1:30pm');
    expect(eventTimeLabel(at('2026-12-14T04:00:00Z'), at('2026-12-14T06:00:00Z'), 'America/New_York')).toBe('11pm–Tomorrow 1am');
  });
});

describe('digestDayDue', () => {
  it("is due from 9:00 to 9:59 in the person's zone, for their day", () => {
    expect(digestDayDue(at('2026-12-13T14:00:00Z'), 'America/New_York')).toBe('2026-12-13');
    expect(digestDayDue(at('2026-12-13T14:59:00Z'), 'America/New_York')).toBe('2026-12-13');
    expect(digestDayDue(at('2026-12-13T13:59:00Z'), 'America/New_York')).toBeNull();
    expect(digestDayDue(at('2026-12-13T15:00:00Z'), 'America/New_York')).toBeNull();
    // 9am in Tokyo is midnight UTC, still Dec 12 in Pacific.
    expect(digestDayDue(at('2026-12-13T00:30:00Z'), 'Asia/Tokyo')).toBe('2026-12-13');
    expect(digestDayDue(at('2026-12-13T00:30:00Z'), 'America/Los_Angeles')).toBeNull();
  });
});
