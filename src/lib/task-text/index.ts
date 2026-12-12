// Reads a one-line task the way Todoist does: "essay fri 5pm !h #reading ~school"
// becomes the title "essay", due Friday at 5pm, high priority, tagged and on
// a board. Shared by the Discord bot's /tda, the web composer and, later,
// Claude, so all three read the same text the same way.
//
// Pure: no database, no clock of its own. Board and tag names come back as
// typed; resolveNames matches them against the user's own.

import { type Priority } from '../tasks';
import { clockAt, findPhrases, type Due, type Phrase } from './dates';
import { describeRrule, findRepeat } from './repeat';

export { describeRrule, normalizeRrule } from './repeat';
export type { Due } from './dates';

export interface TaskTextOptions {
  /** The instant "today" and "in 2 hours" are counted from. */
  now: number;
  /** The writer's IANA zone: dates are their days, times their clock. */
  timeZone: string;
  /** False reads no dates or repeats, for "Not a date". */
  dates?: boolean;
}

export interface ParsedTaskText {
  title: string;
  /** `~name`, without the `~`. */
  board: string | null;
  /** `#name`s, without the `#`. */
  tags: string[];
  priority: Priority;
  /** In the writer's timezone. */
  due: Due | null;
  asap: boolean;
  /** A rolling-recurrence RRULE; `due` is its first occurrence. */
  rrule: string | null;
  /** The rule in words, e.g. "every other tue". */
  repeatLabel: string | null;
  /** The words that were read as the date or repeat, as typed. */
  dateText: string | null;
}

const PRIORITY_WORDS: Record<string, Priority> = {
  h: 3, high: 3, m: 2, med: 2, medium: 2, l: 1, low: 1,
};

const QUOTED = /"[^"]*"|“[^”]*”/g;
const TOKEN = /(^|\s)([~#!])([^\s~#!@"“”]+)/g;
// Words that lead into a date and go with it: "call mom on fri".
const CONNECTOR = /(?:^|\s)((?:due\s+(?:on|by)|on|by|due|at)\s+)$/i;

export function parseTaskText(text: string, options: TaskTextOptions): ParsedTaskText {
  // `scan` is what the date grammar sees: quotes and tokens blanked out with
  // spaces, so every index still points at the same character of `text`.
  const scan = [...text];
  const dropped = new Array<boolean>(text.length).fill(false);
  const blank = (from: number, to: number) => {
    for (let i = from; i < to; i++) scan[i] = ' ';
  };
  const drop = (from: number, to: number) => {
    for (let i = from; i < to; i++) dropped[i] = true;
  };

  // Quoted words are never read as anything; only the quote marks go.
  for (const m of text.matchAll(QUOTED)) {
    blank(m.index, m.index + m[0].length);
    drop(m.index, m.index + 1);
    drop(m.index + m[0].length - 1, m.index + m[0].length);
  }

  let board: string | null = null;
  const tags: string[] = [];
  let priority: Priority = 0;

  for (const m of scan.join('').matchAll(TOKEN)) {
    const [, lead, sigil, name] = m;
    const start = m.index + lead.length;
    if (sigil === '#') {
      // "problem set #3" is a number, not a tag.
      if (/^\d+$/.test(name)) continue;
      if (!tags.some((t) => t.toLowerCase() === name.toLowerCase())) tags.push(name);
    } else if (sigil === '~') {
      board ??= name;
    } else {
      const level = PRIORITY_WORDS[name.toLowerCase()];
      if (level == null) continue;
      priority = level;
    }
    blank(start, start + 1 + name.length);
    drop(start, start + 1 + name.length);
  }

  const read = options.dates === false ? null : readDates(scan.join(''), text, options);
  if (read) {
    blank(read.start, read.end);
    drop(read.start, read.end);
  }

  const title = [...text]
    .filter((_, i) => !dropped[i])
    .join('')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:-]+|[\s,;:-]+$/g, '');

  return {
    title,
    board,
    tags,
    priority,
    due: read?.due ?? null,
    asap: read?.asap ?? false,
    rrule: read?.rrule ?? null,
    repeatLabel: read?.rrule ? describeRrule(read.rrule, read.due?.date) : null,
    dateText: read ? read.text : null,
  };
}

interface DatesRead {
  start: number;
  end: number;
  text: string;
  due: Due | null;
  asap: boolean;
  rrule: string | null;
}

/** The one date or repeat the text carries, and the span it covers. */
function readDates(scan: string, text: string, options: TaskTextOptions): DatesRead | null {
  const clock = clockAt(options.now, options.timeZone);
  // "@fri" always counts, whatever else is in the text.
  const markers = [...scan.matchAll(/(^|\s)@(?=\S)/g)].map((m) => m.index + m[1].length);
  const marked = (start: number) => markers.includes(start - 1);
  const phrases = findPhrases(scan, text, clock, marked);

  const repeat = findRepeat(scan, clock, phrases);
  const explicit = phrases.find((p) => marked(p.start));

  if (repeat && !(explicit && !marked(repeat.start) && explicit.start < repeat.start)) {
    const start = marked(repeat.start) ? repeat.start - 1 : repeat.start;
    return {
      start,
      end: repeat.end,
      text: text.slice(repeat.start, repeat.end),
      due: { date: repeat.date, time: repeat.time },
      asap: false,
      rrule: repeat.rrule,
    };
  }

  const chosen: Phrase | undefined = explicit ?? phrases[0];
  if (!chosen) return null;

  let start = chosen.start;
  if (marked(start)) {
    start -= 1;
  } else {
    const connector = CONNECTOR.exec(scan.slice(0, start));
    if (connector) start -= connector[1].length;
  }
  return {
    start,
    end: chosen.end,
    text: text.slice(chosen.start, chosen.end),
    due: chosen.due,
    asap: chosen.asap,
    rrule: null,
  };
}

/** Lowercase, with spaces and punctuation gone: `~mytasks` finds "My Tasks". */
export function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * Matches the board and tag names in a parse against the user's own,
 * ignoring case, spaces and punctuation. Unknown names come back so the
 * caller can say which ones it didn't find.
 */
export function resolveNames<B extends { name: string }, T extends { name: string }>(
  parsed: Pick<ParsedTaskText, 'board' | 'tags'>,
  boards: B[],
  tags: T[],
): { board: B | null; tags: T[]; unknownBoard: string | null; unknownTags: string[] } {
  const board = parsed.board == null ? null : boards.find((b) => nameKey(b.name) === nameKey(parsed.board!)) ?? null;
  const found: T[] = [];
  const unknownTags: string[] = [];
  for (const name of parsed.tags) {
    const tag = tags.find((t) => nameKey(t.name) === nameKey(name));
    if (tag) {
      if (!found.includes(tag)) found.push(tag);
    } else {
      unknownTags.push(name);
    }
  }
  return {
    board,
    tags: found,
    unknownBoard: parsed.board != null && !board ? parsed.board : null,
    unknownTags,
  };
}
