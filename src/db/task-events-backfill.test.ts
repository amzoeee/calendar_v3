// Migration 0021's backfill: a database at 0020 with tasks and completions in
// it, then 0021 on top. Its own database and migration folders, so the app's
// `db` isn't involved.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { afterAll, expect, it } from 'vitest';
import { dateToServerDbString } from '@/lib/timezone';

const FULL = path.join(process.cwd(), 'drizzle');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backfill-test-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** The migrations folder as it was before 0021. */
function folderBefore0021(): string {
  const dir = path.join(tmp, 'drizzle');
  fs.mkdirSync(path.join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(fs.readFileSync(path.join(FULL, 'meta/_journal.json'), 'utf8'));
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx < 21);
  fs.writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  for (const e of journal.entries as { tag: string }[]) {
    fs.copyFileSync(path.join(FULL, `${e.tag}.sql`), path.join(dir, `${e.tag}.sql`));
  }
  return dir;
}

/** What the app writes for a UTC "YYYY-MM-DD HH:MM:SS": Pacific wall clock. */
const pacific = (utc: string) => dateToServerDbString(new Date(`${utc.replace(' ', 'T')}Z`));

it('logs every existing task as created, in Pacific time, and every completion as completed', () => {
  const sqlite = new Database(':memory:');
  const db = drizzle(sqlite);
  migrate(db, { migrationsFolder: folderBefore0021() });

  const run = (sql: string, ...params: unknown[]) => sqlite.prepare(sql).run(...params);
  run(`INSERT INTO users (id, username, password_hash) VALUES (1, 'kabir', 'x')`);
  run(`INSERT INTO task_boards (id, name, order_index, user_id) VALUES (1, 'School', 0, 1)`);
  run(`INSERT INTO tags (id, name, color, order_index, user_id) VALUES (1, 'reading', '#fff', 0, 1)`);

  // Either side of both daylight-saving changes, plus a spread of random
  // moments, so the hand-written rule is checked against the app's own.
  const moments = [
    '2026-03-08 09:59:59', '2026-03-08 10:00:00',
    '2026-11-01 08:59:59', '2026-11-01 09:00:00',
    '2025-01-01 03:00:00', '2026-07-01 19:00:00',
  ];
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 300; i++) {
    const ms = Date.UTC(2020, 0, 1) + random() * (Date.UTC(2031, 0, 1) - Date.UTC(2020, 0, 1));
    moments.push(new Date(ms).toISOString().slice(0, 19).replace('T', ' '));
  }
  moments.forEach((createdAt, i) =>
    run(`INSERT INTO tasks (id, user_id, board_id, order_index, title, created_at) VALUES (?, 1, 1, 0, ?, ?)`, i + 1, `task ${i + 1}`, createdAt),
  );

  // Task 1: a numbered repeat with a tag, completed twice; task 2 a subtask.
  run(`UPDATE tasks SET title = 'Problem Set {n}', counter_value = 3, rrule = 'FREQ=WEEKLY', priority = 2, due_datetime = '2026-03-18 17:00:00', due_has_time = 1 WHERE id = 1`);
  run(`UPDATE tasks SET parent_id = 1, depth = 1 WHERE id = 2`);
  run(`INSERT INTO task_tags (task_id, tag_id) VALUES (1, 1)`);
  run(`INSERT INTO task_completions (user_id, task_id, completed_at, title_snapshot, due_snapshot) VALUES (1, 1, '2026-03-04 18:00:00', 'Problem Set 1', '2026-03-04 17:00:00')`);
  run(`INSERT INTO task_completions (user_id, task_id, completed_at, title_snapshot, due_snapshot) VALUES (1, 1, '2026-03-11 16:30:00', 'Problem Set 2', '2026-03-11 17:00:00')`);

  migrate(db, { migrationsFolder: FULL });

  const events = sqlite.prepare(`SELECT * FROM task_events ORDER BY id`).all() as Record<string, unknown>[];
  const created = events.filter((e) => e.kind === 'created');
  expect(created).toHaveLength(moments.length);
  for (const e of created) {
    expect(e.at, `task ${e.task_id}`).toBe(pacific(moments[(e.task_id as number) - 1]));
    expect(e.source).toBeNull();
  }
  expect(events.find((e) => e.task_id === 3)?.at).toBe('2026-11-01 01:59:59');
  expect(events.find((e) => e.task_id === 4)?.at).toBe('2026-11-01 01:00:00');

  const first = created.find((e) => e.task_id === 1)!;
  expect(first).toMatchObject({
    title: 'Problem Set 3',
    board_id: 1,
    board_name: 'School',
    priority: 2,
    due_datetime: '2026-03-18 17:00:00',
    due_has_time: 1,
    rrule: 'FREQ=WEEKLY',
    tags: '["reading"]',
  });
  expect(created.find((e) => e.task_id === 2)).toMatchObject({ parent_id: 1, depth: 1, tags: '[]' });

  const completed = events.filter((e) => e.kind === 'completed');
  expect(completed.map((e) => [e.task_id, e.at, e.title, e.due_datetime])).toEqual([
    [1, '2026-03-04 18:00:00', 'Problem Set 1', '2026-03-04 17:00:00'],
    [1, '2026-03-11 16:30:00', 'Problem Set 2', '2026-03-11 17:00:00'],
  ]);

  // In time order, so ids follow the order things happened.
  const ats = events.map((e) => e.at as string);
  expect(ats).toEqual([...ats].sort());
});
