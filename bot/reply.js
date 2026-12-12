// Pure helpers for shaping what the bot says back.

const { markerTime } = require('./log-lines');
const { formatLength } = require('./remind');
const { pinText } = require('./todos');

/** Where a scan's lines start from, for the reply. */
function boundaryText(marker, messagesScanned) {
  if (!marker) return `from the last ${messagesScanned} messages`;
  const time = markerTime(marker);
  return time ? `since the last \`---\`, starting at ${time}` : 'since the last `---`';
}

/** The text to stage. A timed marker goes along so the app starts there. */
function stageText(marker, lines) {
  return [...(marker && markerTime(marker) ? [marker] : []), ...lines].join('\n');
}

/**
 * Warns when a scan stopped because it ran out of lookback or was cancelled
 * rather than because it found a boundary — what it took may be only part of the log.
 */
function capWarning(markerFound, hitCap, messagesScanned, stopped = false) {
  if (markerFound) return '';
  if (stopped) {
    return (
      `\n\n:octagonal_sign: cancelled manually after ${messagesScanned} messages without finding a ` +
      '`---` marker, so this may be only part of the log'
    );
  }
  if (!hitCap) return '';
  return (
    `\n\n:warning: stopped at the ${messagesScanned}-message lookback limit without finding a ` +
    '`---` marker, post a marker where the log starts!'
  );
}



/**
 * Splits lines into groups that each fit inside `budget` characters. Discord
 * rejects a message over 2000 and a long day's log can pass that; splitting on
 * line boundaries keeps every block copy-pasteable.
 *
 * A single line longer than the budget gets its own group rather than being
 * cut in half — Discord will reject it, which is a better failure than handing
 * someone a silently truncated log line.
 */
function chunkLines(lines, budget) {
  const chunks = [];
  let current = [];
  let size = 0;

  for (const line of lines) {
    if (current.length > 0 && size + line.length + 1 > budget) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(line);
    size += line.length + 1;
  }
  if (current.length > 0) chunks.push(current);

  return chunks;
}

function reminderText(reminder) {
  if (!reminder) return 'off';
  const length = formatLength(reminder.minutes);
  return `${reminder.persistent === false ? `once after ${length}` : `every ${length}`} in <#${reminder.channelId}>`;
}

/** /profile's reply, from a linked account's status. */
function profileText(status, discordUsername) {
  return [
    `trackurtime account: **${status.username}**`,
    `discord username: **${discordUsername}**`,
    `timezone: ${status.timeZone ? `**${status.timeZone}**` : 'none on this link, run `/link` again to set it'}`,
    `remind-log: ${reminderText(status.reminders?.log)}`,
    `remind-fetch: ${reminderText(status.reminders?.fetch)}`,
    `\`---\` after approving: ${status.postMarker ? 'on' : 'off'}`,
    `pinned to-do list: ${pinText(status.todoPin)}`,
  ].join('\n');
}

/**
 * Pairs each staged event with the messages behind the line it came from.
 * Walks forward, so lines the app skipped don't shift the rest. `sources[i]`
 * are the messages behind `lines[i]`.
 */
function eventSources(events, lines, sources) {
  let next = 0;
  return events.map((event) => {
    const i = lines.indexOf(event.line, next);
    if (i === -1) return [];
    next = i + 1;
    return sources[i];
  });
}

module.exports = { boundaryText, capWarning, chunkLines, eventSources, profileText, stageText };
