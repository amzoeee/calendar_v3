import Database from 'better-sqlite3';
import fs from 'node:fs';
import { expect, it } from 'vitest';

const migration = fs.readFileSync('drizzle/0016_utc_times.sql', 'utf8');

function pacificDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE events (id integer, start_datetime text NOT NULL, end_datetime text NOT NULL, original_start text);
    CREATE TABLE tasks (id integer, due_datetime text, due_has_time integer, remind_at text, remind_time_of_day text, completed_at text);
    CREATE TABLE task_completions (completed_at text NOT NULL, due_snapshot text);
    CREATE TABLE task_events (at text NOT NULL, snapshot text NOT NULL);
  `);
  return db;
}

it('turns Pacific times into UTC, daylight saving included', () => {
  const db = pacificDb();
  const add = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?)');
  add.run(1, '2026-01-15 09:00:00', '2026-01-15 10:00:00', null);
  add.run(2, '2026-07-15 23:00:00', '2026-07-16 07:00:00', '2026-01-01 23:00:00');
  add.run(3, '2026-03-08 01:59:00', '2026-03-08 03:00:00', null);
  add.run(4, '2026-11-01 01:30:00', '2026-11-01 02:00:00', null);
  db.exec(migration);
  expect(db.prepare('SELECT * FROM events').raw().all()).toEqual([
    [1, '2026-01-15 17:00:00', '2026-01-15 18:00:00', null],
    [2, '2026-07-16 06:00:00', '2026-07-16 14:00:00', '2026-01-02 07:00:00'],
    [3, '2026-03-08 09:59:00', '2026-03-08 10:00:00', null],
    [4, '2026-11-01 08:30:00', '2026-11-01 10:00:00', null],
  ]);
});

it('converts task history and changes nothing the second time', () => {
  const db = pacificDb();
  db.exec(`
    INSERT INTO task_completions VALUES ('2026-07-01 12:00:00', NULL);
    INSERT INTO task_events VALUES ('2026-07-01 12:00:00', '{"title":"a","due":"2026-01-01 23:59:00","starred":false}');
    INSERT INTO task_events VALUES ('2026-07-01 12:00:00', '{"title":"b","due":null}');
  `);
  const all = () => [db.prepare('SELECT * FROM task_completions').raw().all(), db.prepare('SELECT * FROM task_events').raw().all()];
  db.exec(migration);
  const once = all();
  expect(once).toEqual([
    [['2026-07-01 19:00:00', null]],
    [
      ['2026-07-01 19:00:00', '{"title":"a","due":"2026-01-02 07:59:00","starred":false}'],
      ['2026-07-01 19:00:00', '{"title":"b","due":null}'],
    ],
  ]);
  db.exec(migration);
  expect(all()).toEqual(once);
});

it("gives a reminder's time of day back in its owner's timezone", () => {
  const db = pacificDb();
  const add = db.prepare('INSERT INTO tasks VALUES (?, ?, 0, NULL, ?, NULL)');
  add.run(1, '2026-07-10 23:59:00', '09:00'); // LA
  add.run(2, '2026-07-10 20:59:00', '06:00'); // New York, typed as 9:00
  add.run(3, '2026-07-10 07:59:00', '17:00'); // Tokyo, typed as 9:00
  db.exec(migration);
  expect(db.prepare('SELECT remind_time_of_day FROM tasks').pluck().all()).toEqual(['09:00', '09:00', '09:00']);
});
