// /tda with Claude: Claude reads the line into the same fields the fixed
// rules in src/lib/task-text do, checked against the person's own boards and
// tags. Anything wrong with the run or the reading falls back to the fixed
// rules, and says why.

import { z } from 'zod';
import { getBoards, getTaskTagOptions } from '@/features/tasks/server/queries';
import { describeRrule, normalizeRrule, parseTaskText, resolveNames, type ParsedTaskText } from '@/lib/task-text';
import { clockAt } from '@/lib/task-text/dates';
import { addDays, isoWeekday } from '@/lib/task-text/calendar';
import { SHORT_DAYS } from '@/lib/task-text/words';
import type { Priority } from '@/lib/tasks';
import { track } from '@/lib/usage';
import type { ClaudeFailure } from './failure';
import { runClaude, type JobSetup } from './runner';
import { getClaudeAccess, type ClaudeAccess } from './settings';

// Long enough for a cold start and a slow answer; the bot waits a minute.
const TIMEOUT_MS = 30_000;

export const TDA_SYSTEM_PROMPT = `You read one line someone typed to add a task to their to-do list, and reply with only a JSON object, no other text:
{"title": string, "board": string or null, "tags": [string], "priority": 0-3, "due_date": "YYYY-MM-DD" or null, "due_time": "HH:MM" or null, "asap": boolean, "repeat": string or null, "date_text": string or null}

- title: the task in the writer's own words, with the words you read as its date, repeat, priority, tags or board taken out. Don't rephrase, translate or fix spelling.
- board: one of their boards, when the line names it ("~school", "on my school list"), spelled as in the list. Otherwise null.
- tags: their tags the line names ("#reading", "tag it reading"), spelled as in the list. Only tags in the list, never ones you think fit.
- priority: 3 high ("!h", "!1", "high priority", "urgent"), 2 medium ("!m"), 1 low ("!l"), 0 when not given.
- due_date, due_time: when it's due, in the writer's timezone, counted from today. due_time is 24-hour and null when only a day is given. "tonight" is 21:00, "this evening" 18:00, "this weekend" Saturday, "next week" Monday of next week.
- asap: true only for "asap", "as soon as possible" or "now", with due_date null.
- repeat: an RRULE when it repeats ("every mon", "daily", "every other week", "every 3rd fri"): FREQ=DAILY, WEEKLY, MONTHLY or YEARLY, then ;INTERVAL=n, then optionally ;BYDAY=MO,WE (weekly days), ;BYDAY=3FR or ;BYDAY=-1FR (nth or last weekday, monthly) or ;BYMONTHDAY=15. With a repeat, due_date is the first time it's due.
- date_text: the words of the line you read as the date or repeat, copied exactly as typed, or null when there are none.

Words that only look like a date stay in the title when they name the task, like "read 1984" or "email may". Words in quotes are never read as anything.`;

/** Today and the two weeks after, so Claude needn't count days itself. */
function calendarLines(today: string): string {
  const days = Array.from({ length: 15 }, (_, i) => addDays(today, i));
  return days.map((d) => `${SHORT_DAYS[isoWeekday(d)]} ${d}`).join(', ');
}

export function tdaPrompt(input: { text: string; now: number; timeZone: string; boards: string[]; tags: string[] }): string {
  const clock = clockAt(input.now, input.timeZone);
  const time = `${String(Math.floor(clock.minutes / 60)).padStart(2, '0')}:${String(clock.minutes % 60).padStart(2, '0')}`;
  return [
    `Now: ${SHORT_DAYS[isoWeekday(clock.today)]} ${clock.today} ${time}, timezone ${input.timeZone}.`,
    `Days ahead: ${calendarLines(clock.today)}.`,
    `Their boards: ${input.boards.length ? input.boards.join(', ') : 'none'}.`,
    `Their tags: ${input.tags.length ? input.tags.join(', ') : 'none'}.`,
    '',
    `The line: ${input.text}`,
  ].join('\n');
}

const Reading = z.object({
  title: z.string(),
  board: z.string().nullable(),
  tags: z.array(z.string()),
  priority: z.number().int().min(0).max(3),
  due_date: z.string().nullable(),
  due_time: z.string().nullable(),
  asap: z.boolean(),
  repeat: z.string().nullable(),
  date_text: z.string().nullable(),
});

function isCalendarDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [y, m, d] = date.split('-').map(Number);
  const asDate = new Date(Date.UTC(y, m - 1, d));
  return asDate.getUTCFullYear() === y && asDate.getUTCMonth() === m - 1 && asDate.getUTCDate() === d;
}

/** "9:05" or "09:05" to "09:05"; null when it isn't a time of day. */
function clockTime(time: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

export type CheckedReading = { ok: true; parsed: ParsedTaskText } | { ok: false; why: string };

/**
 * Turns Claude's answer into the fixed rules' shape, or says what was wrong
 * with it. Board and tags must be ones the person has: a name Claude made up
 * would otherwise become "you don't have a tag called ..." for a tag they
 * never typed.
 */
export function checkReading(
  answer: string,
  ctx: { text: string; boards: { name: string }[]; tags: { name: string }[] },
): CheckedReading {
  const json = answer.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, why: 'it answered with something other than JSON' };
  }
  const shape = Reading.safeParse(raw);
  if (!shape.success) return { ok: false, why: 'its answer was missing fields' };
  const r = shape.data;

  const title = r.title.replace(/\s+/g, ' ').trim();
  if (!title) return { ok: false, why: 'it found no title' };

  const names = resolveNames({ board: r.board, tags: r.tags }, ctx.boards, ctx.tags);
  if (names.unknownBoard) return { ok: false, why: `it named a board you don't have (${names.unknownBoard})` };
  if (names.unknownTags.length) return { ok: false, why: `it named a tag you don't have (${names.unknownTags.join(', ')})` };

  if (r.due_date != null && !isCalendarDate(r.due_date)) return { ok: false, why: `"${r.due_date}" isn't a date` };
  const time = r.due_time == null ? null : clockTime(r.due_time);
  if (r.due_time != null && (time == null || r.due_date == null)) return { ok: false, why: 'it gave a time without a day' };
  if (r.asap && r.due_date != null) return { ok: false, why: 'it read both ASAP and a date' };

  const rrule = r.repeat == null ? null : normalizeRrule(r.repeat);
  if (r.repeat != null && rrule == null) return { ok: false, why: `"${r.repeat}" isn't a repeat it can save` };
  if (rrule && r.due_date == null) return { ok: false, why: 'it read a repeat without a first date' };

  const hasDate = r.due_date != null || r.asap;
  const dateText = r.date_text?.trim() || null;
  if (hasDate && (!dateText || !ctx.text.toLowerCase().includes(dateText.toLowerCase()))) {
    return { ok: false, why: "it couldn't say which words were the date" };
  }

  return {
    ok: true,
    parsed: {
      title,
      board: names.board?.name ?? null,
      tags: names.tags.map((t) => t.name),
      priority: r.priority as Priority,
      due: r.due_date ? { date: r.due_date, time } : null,
      asap: r.asap,
      rrule,
      repeatLabel: rrule ? describeRrule(rrule, r.due_date) : null,
      dateText: hasDate ? dateText : null,
    },
  };
}

export interface LineReading {
  parsed: ParsedTaskText;
  readBy: 'claude' | 'rules';
  /** Why Claude's reading wasn't used, when Claude is on and it wasn't. */
  fallback: ClaudeFailure | null;
}

export function tdaSetup(userId: number, access: ClaudeAccess): JobSetup {
  return {
    userId,
    job: 'tda',
    token: access.token,
    model: access.tdaModel,
    systemPrompt: TDA_SYSTEM_PROMPT,
    maxTurns: 1,
    effort: 'low',
  };
}

/** Reads a /tda line, with Claude when it's on for the person. */
export async function readTaskLine(userId: number, timeZone: string, text: string): Promise<LineReading> {
  const now = Date.now();
  const rules = (fallback: ClaudeFailure | null): LineReading => ({
    parsed: parseTaskText(text, { now, timeZone }),
    readBy: 'rules',
    fallback,
  });

  const access = await getClaudeAccess(userId);
  if (!access) return rules(null);

  const boards = await getBoards(userId);
  const tags = await getTaskTagOptions(userId);
  const prompt = tdaPrompt({ text, now, timeZone, boards: boards.map((b) => b.name), tags: tags.map((t) => t.name) });
  const run = await runClaude(tdaSetup(userId, access), prompt, { timeoutMs: TIMEOUT_MS, timeZone });

  let failure = run.failure;
  if (!failure) {
    const checked = checkReading(run.text ?? '', { text, boards, tags });
    if (checked.ok) {
      track(userId, 'claude.tda', { result: 'claude', warm: run.timing.warm });
      return { parsed: checked.parsed, readBy: 'claude', fallback: null };
    }
    failure = { kind: 'invalid', reason: `Claude's reading didn't check out, ${checked.why}`, detail: run.text ?? undefined };
    console.warn(`[claude] tda reading for user ${userId} rejected (${checked.why}): ${run.text}`);
  }
  track(userId, 'claude.tda', { result: failure.kind, warm: run.timing.warm });
  return rules(failure);
}
