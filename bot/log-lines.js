// The marker that separates "already imported" from "new": a line that opens
// with three or more dashes, em-dashes or box-drawing dashes. Any number of
// them counts, and anything after them is allowed — a Discord copy-paste
// separator like `--- Yesterday at 9:00 PM ---` is still a marker. Log lines
// open with a digit, so nothing legitimate is swallowed.
const MARKER = /^\s*[-—─]{3,}/;

// A marker carrying the time tracking restarts from: `---10am`, `--- 1030`.
// The first line after it then covers that time onward, not the gap before.
const TIMED_MARKER = /^\s*[-—─]{3,}\s*(\d{1,2}:\d{2}|\d{1,4})\s*(am|pm)?\s*$/i;

// A log line: a shorthand or colon time, an optional am/pm, then the activity.
// Deliberately the same shape the calendar's own parser accepts, so the bot
// never sends a line the app will silently drop.
const LOG_LINE = /^(\d{1,2}:\d{2}|\d{1,4})\s*(am|pm)?\s+(.+)$/i;

function isMarker(line) {
  return MARKER.test(line);
}

/**
 * Whether `timeStr` is a time the calendar can read: 9, 930, 0930, 1430, 10:30.
 * Mirrors parseShorthandTime in src/lib/discord-log.ts.
 */
function isValidShorthandTime(timeStr) {
  timeStr = timeStr.replace(':', '');

  let hour;
  let minute;

  if (timeStr.length <= 2) {
    hour = parseInt(timeStr, 10);
    minute = 0;
  } else if (timeStr.length === 3) {
    hour = parseInt(timeStr[0], 10);
    minute = parseInt(timeStr.slice(1), 10);
  } else if (timeStr.length === 4) {
    hour = parseInt(timeStr.slice(0, 2), 10);
    minute = parseInt(timeStr.slice(2), 10);
  } else {
    return false;
  }

  return !Number.isNaN(hour) && !Number.isNaN(minute) && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

/** The time on a timed marker, like `10am`, or null for a plain one. */
function markerTime(line) {
  const match = line.match(TIMED_MARKER);
  if (!match || !isValidShorthandTime(match[1])) return null;
  return match[1] + (match[2] ?? '').toLowerCase();
}

function isLogLine(line) {
  const match = line.trim().match(LOG_LINE);
  return match !== null && isValidShorthandTime(match[1]);
}

// A name of `^n` copies the name of the author's nth log line back; `.` is `^1`.
const NAME_REF = /^(?:\.|\^(\d+))$/;

/** How many lines back a `time .` or `time ^n` line points, or null for an ordinary line. */
function nameRef(line) {
  const match = line.trim().match(LOG_LINE);
  const ref = match && match[3].trim().match(NAME_REF);
  if (!ref) return null;
  const back = ref[1] === undefined ? 1 : Number(ref[1]);
  // `^0` isn't a reference, so it stays a name.
  return Number.isSafeInteger(back) && back >= 1 ? back : null;
}

function titleOf(line) {
  return line.trim().match(LOG_LINE)[3].trim();
}

/**
 * Fills in the names of `.` and `^n` lines, each author on their own: the
 * lines above the marker (`above`, newest-first) count as history, but only
 * `entries` come back. A line pointing at another reference takes that
 * one's name. Returns whether any entry still points further back than this
 * history goes.
 */
function resolveNameRefs(entries, above) {
  let unresolved = false;
  const byAuthor = new Map();
  for (const entry of entries) {
    if (!byAuthor.has(entry.message.authorId)) byAuthor.set(entry.message.authorId, []);
    byAuthor.get(entry.message.authorId).push(entry);
  }
  for (const [author, own] of byAuthor) {
    const history = [...(above.get(author) ?? [])].reverse();
    const names = [];
    const all = [...history.map((line) => ({ line })), ...own];
    all.forEach((item, i) => {
      const back = nameRef(item.line);
      names.push(back === null ? titleOf(item.line) : (names[i - back] ?? null));
      // Only lines after the marker are rewritten; the history is just for reading.
      if (i < history.length || back === null) return;
      if (names[i] === null) {
        unresolved = true;
        return;
      }
      const written = titleOf(item.line);
      item.line = item.line.slice(0, item.line.length - written.length) + names[i];
    });
  }
  return unresolved;
}

/**
 * Walks a channel's messages newest-first and pulls out the log lines written
 * since the last marker.
 *
 * `messages` arrives newest-first, each `{ content, authorId, createdAt, fromBot }`,
 * `fromBot` meaning the bot posted it itself rather than as a /log reply.
 * Only `authorId === userId` contributes lines — a log channel is usually
 * shared — unless `userId` is null, which takes everyone's. Likewise only that
 * author's markers and the bot's end the scan, so someone else's `---10am`
 * can't cut your log short or move its start.
 *
 * A `time ^n` line takes the name of its author's nth line back, and
 * `time .` is `time ^1`, looking past the marker if it has to. `unresolved`
 * says some still need an earlier line than `messages` holds; they stay as
 * written if none turns up.
 *
 * Returns the lines chronologically, plus whether a marker was actually found:
 * without one the caller knows it hit the end of its search rather than a
 * real boundary. `startAt` is when the marker was posted, since it marks the
 * end of the previous event, or the oldest line's message without one.
 * `latest` is the newest line and the message it came from, `sources` every
 * line's message. `marker` is the marker line itself, trimmed.
 */
function collectLogLines(messages, userId) {
  // Newest-first while reading.
  const entries = [];
  // Each author's log lines above the marker, newest-first, read only as history.
  const above = new Map();
  let markerFound = false;
  let startAt = null;
  let marker = null;
  let markerMessage = null;

  const resolved = () => !resolveNameRefs(entries.map((e) => ({ ...e })).reverse(), above);

  for (const message of messages) {
    const messageLines = message.content.split(/\r?\n/).reverse();

    for (const raw of messageLines) {
      if (markerFound) {
        // History only for people with lines after the marker.
        if (isLogLine(raw) && entries.some((e) => e.message.authorId === message.authorId)) {
          if (!above.has(message.authorId)) above.set(message.authorId, []);
          above.get(message.authorId).push(raw.trim());
        }
        continue;
      }
      if (isMarker(raw) && (userId === null || message.authorId === userId || message.fromBot)) {
        markerFound = true;
        marker = raw.trim();
        markerMessage = message;
        startAt = message.createdAt;
        continue;
      }
      if (userId !== null && message.authorId !== userId) continue;
      if (isLogLine(raw)) {
        entries.push({ line: raw.trim(), message });
        startAt = message.createdAt;
      }
    }
    if (markerFound && resolved()) break;
  }

  entries.reverse();
  const unresolved = resolveNameRefs(entries, above);

  return {
    lines: entries.map((entry) => entry.line),
    sources: entries.map((entry) => entry.message),
    markerFound,
    startAt,
    latest: entries.at(-1) ?? null,
    marker,
    markerMessage,
    unresolved,
  };
}

function activityOf(line) {
  const match = line.trim().match(LOG_LINE);
  return match ? match[3].trim().toLowerCase() : null;
}

/** Indexes of each run of back-to-back lines with the same activity. */
function repeatRuns(lines) {
  const runs = [];
  lines.forEach((line, i) => {
    if (i > 0 && activityOf(line) === activityOf(lines[i - 1])) runs.at(-1).push(i);
    else runs.push([i]);
  });
  return runs;
}

/**
 * Collapses runs of the same activity into one line. A line's time is when
 * that activity *ended*, so the last of the run is kept: `1400 study` then
 * `1500 study` becomes a single study event ending at 1500.
 */
function mergeRepeats(lines) {
  return repeatRuns(lines).map((run) => lines[run.at(-1)]);
}

/**
 * Minutes past midnight a log line's time could mean. One value when it's
 * unambiguous; both readings for a bare 1-12 like `630`.
 */
function possibleMinutes(line) {
  const match = line.trim().match(LOG_LINE);
  if (!match || !isValidShorthandTime(match[1])) return [];

  const digits = match[1].replace(':', '');
  const [hourStr, minuteStr] = match[1].includes(':')
    ? match[1].split(':')
    : digits.length <= 2
      ? [digits, '0']
      : [digits.slice(0, digits.length - 2), digits.slice(-2)];
  const hour = parseInt(hourStr, 10);
  const minute = parseInt(minuteStr, 10);

  const ampm = match[2]?.toLowerCase();
  if (ampm) return [((hour % 12) + (ampm === 'pm' ? 12 : 0)) * 60 + minute];
  if (hour === 0 || hour > 12) return [hour * 60 + minute];
  return [(hour % 12) * 60 + minute, ((hour % 12) + 12) * 60 + minute];
}

/**
 * 0 when a timed marker's time had already come round on the day it was
 * posted, `minutes` past midnight; -1 when it means the day before, like
 * `---1130pm` posted at 1am.
 */
function markerDayOffset(marker, minutes) {
  const time = markerTime(marker);
  if (!time) return 0;
  return possibleMinutes(`${time} x`).some((m) => m <= minutes) ? 0 : -1;
}

/** Whether two lines could carry the same time of day. */
function sameTime(a, b) {
  const minutesA = possibleMinutes(a);
  return possibleMinutes(b).some((m) => minutesA.includes(m));
}

module.exports = {
  activityOf,
  collectLogLines,
  isLogLine,
  isMarker,
  isValidShorthandTime,
  markerDayOffset,
  markerTime,
  mergeRepeats,
  repeatRuns,
  sameTime,
};
