// Pure helpers for shaping what the bot says back.

const { markerTime } = require('./log-lines');
const { formatLength } = require('./remind');
const { homeText } = require('./todos');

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
    ...homeText(status),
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

// ---- /claude

// Discord rejects a message over 2000 characters.
const MESSAGE_LIMIT = 2000;

/** Why /claude can't run for this person, and how to turn it on. */
function claudeOffText(reason, publicUrl) {
  const settings = `${publicUrl}/settings#claude`;
  if (reason === 'off') return `Claude is switched off for you, turn it on in Settings → Claude in Discord: ${settings}`;
  return (
    "Claude isn't set up for you yet. it runs on your own Claude plan: in Settings → Claude in Discord, " +
    `click Sign in with Claude (which also lets it read your claude.ai connectors), or run \`claude setup-token\` ` +
    `in a terminal and paste the token it prints: ${settings}`
  );
}

/** The reply when the app couldn't get an answer from Claude. */
function claudeFailureText(result) {
  return `${result.reason || 'Claude ran into an error'} :(`;
}

/**
 * Splits an answer into messages under Discord's limit, at a line break when
 * there is one, so a list isn't cut mid-item.
 */
function splitAnswer(text, limit = MESSAGE_LIMIT) {
  const parts = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const cut = rest.lastIndexOf('\n', limit);
    const at = cut > limit / 2 ? cut : limit;
    parts.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

// Why a follow-up started a new conversation, as `fresh` from the app says.
const FRESH_NOTES = {
  expired: 'started a new conversation, the last one was over 30 minutes ago',
  private: 'started a new conversation, the last one was private',
  gone: "started a new conversation, the last one couldn't be picked back up",
};

/**
 * Claude's answer as Discord messages, with a small first line when a
 * follow-up couldn't continue its conversation.
 */
function claudeAnswerParts(result) {
  const note = FRESH_NOTES[result.fresh];
  return splitAnswer(note ? `-# ${note}\n${result.answer}` : result.answer);
}

module.exports = {
  claudeAnswerParts,
  boundaryText,
  capWarning,
  chunkLines,
  eventSources,
  claudeFailureText,
  claudeOffText,
  profileText,
  splitAnswer,
  stageText,
};
