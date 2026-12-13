const config = require('./config');

// Well inside the 15 minutes Discord gives to answer a deferred command.
const TIMEOUT_MS = 15_000;
// With Claude on, /tda waits for Claude to read the line (the app gives up
// after 30 seconds and uses the fixed rules), and /claude for a whole answer
// (the app gives up after 4 minutes).
const TDA_TIMEOUT_MS = 60_000;
const CLAUDE_TIMEOUT_MS = 5 * 60_000;

async function call(path, { method = 'GET', body, timeoutMs = TIMEOUT_MS } = {}) {
  let response;
  try {
    response = await fetch(`${config.apiUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${config.botSecret}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    // Down, restarting, or hung: callers show this as "could not reach".
    return { ok: false, status: 0, error: error.name === 'TimeoutError' ? 'timed out' : 'unreachable' };
  }

  let payload = {};
  try {
    payload = await response.json();
  } catch {
    // A non-JSON body means the app is broken or something else answered on
    // that port; `ok: false` with no error string is handled by callers.
  }

  return { ok: response.ok, status: response.status, ...payload };
}

// homeChannelId is the server channel /link was run in, null from a DM.
const createLinkCode = (discordUserId, discordUsername, homeChannelId) =>
  call('/api/discord/link', { method: 'POST', body: { discordUserId, discordUsername, homeChannelId } });

const getLinkStatus = (discordUserId) =>
  call(`/api/discord/link?discordUserId=${encodeURIComponent(discordUserId)}`);

const stageLog = (payload) => call('/api/discord/stage', { method: 'POST', body: payload });

const clearStaged = (discordUserId) =>
  call('/api/discord/clear', { method: 'POST', body: { discordUserId } });

const setMarkerPreference = (discordUserId, enabled) =>
  call('/api/discord/marker-pref', { method: 'POST', body: { discordUserId, enabled } });

// minutes null turns the reminder off.
const setReminder = (discordUserId, kind, minutes, channelId, persistent) =>
  call('/api/discord/reminders', { method: 'POST', body: { discordUserId, kind, minutes, channelId, persistent } });

const listReminders = () => call('/api/discord/reminders');

const listApprovedMarkers = () => call('/api/discord/markers');

const acknowledgeMarkers = (ids) => call('/api/discord/markers', { method: 'POST', body: { ids } });

const listTodos = (discordUserId) => call(`/api/discord/todos?discordUserId=${encodeURIComponent(discordUserId)}`);

// Public for a typed tda in the home channel, private for /tda.
const addTodo = (discordUserId, text, isPublic) =>
  call('/api/discord/todos', { method: 'POST', body: { discordUserId, text, public: isPublic }, timeoutMs: TDA_TIMEOUT_MS });

// isPublic: a typed `cl`, answered in the home channel for everyone there.
// files: [{ name, mediaType, data }], data in base64. A follow-up names what
// it answers: replyTo (the Discord message of a typed answer) or
// conversationId (from /claude's Reply button); plainReply is a reply without
// `cl`, which the app ignores (204) unless it continues their conversation.
const askClaude = (discordUserId, { text, isPublic = false, files = [], replyTo = null, conversationId = null, plainReply = false }) =>
  call('/api/discord/claude', {
    method: 'POST',
    body: { discordUserId, text, public: isPublic, files, replyTo, conversationId, plainReply },
    timeoutMs: CLAUDE_TIMEOUT_MS,
  });

// The messages a typed `cl` answer was posted in, so a reply to one continues it.
const noteClaudeMessages = (discordUserId, conversationId, messageIds) =>
  call('/api/discord/claude/messages', { method: 'POST', body: { discordUserId, conversationId, messageIds } });

const completeTodo = (discordUserId, number) =>
  call('/api/discord/todos/complete', { method: 'POST', body: { discordUserId, number } });

// letter null: the task ticked off most recently today.
const uncompleteTodo = (discordUserId, letter = null) =>
  call('/api/discord/todos/uncomplete', { method: 'POST', body: { discordUserId, letter } });

const removeTodo = (discordUserId, number) =>
  call('/api/discord/todos/remove', { method: 'POST', body: { discordUserId, number } });

const notADate = (discordUserId, taskId) =>
  call('/api/discord/todos/not-a-date', { method: 'POST', body: { discordUserId, taskId } });

const setTodoPublic = (discordUserId, number, isPublic) =>
  call('/api/discord/todos/visibility', { method: 'POST', body: { discordUserId, number, public: isPublic } });

const listStalePins = () => call('/api/discord/todos/pins');

// `synced` is where both lists are now: { channel, channelError, dmMessageId }.
const acknowledgePins = (discordUserId, version, day, synced) =>
  call('/api/discord/todos/pins', { method: 'POST', body: { discordUserId, version, day, ...synced } });

const listQueuedMessages = () => call('/api/discord/messages');

const acknowledgeMessages = (ids) => call('/api/discord/messages', { method: 'POST', body: { ids } });

// Reminder DMs that are due; the app records each as sent when it hands it over.
const listDmReminders = () => call('/api/discord/dm-reminders');

// [{ userId, keys }] for DMs that failed for a passing reason, to retry next poll.
const releaseDmReminders = (releases) => call('/api/discord/dm-reminders', { method: 'POST', body: { releases } });

// action: complete, snooze or tomorrow, from a reminder DM's buttons.
const actOnTaskReminder = (discordUserId, { taskId, action, occurrence }) =>
  call('/api/discord/dm-reminders/task', { method: 'POST', body: { discordUserId, taskId, action, occurrence } });

// Fire-and-forget: a failed report must never affect the command itself.
const reportUsage = (discordUserId, command, options = []) =>
  call('/api/discord/usage', { method: 'POST', body: { discordUserId, command, options } }).catch(() => {});

// The same failure again within this window isn't re-sent, so a fault in the
// marker poll doesn't log every 15 seconds.
const REPEAT_WINDOW_MS = 10 * 60_000;
const lastReported = new Map();

// Fire-and-forget, like reportUsage.
function reportError(location, error, discordUserId = null) {
  const message = (error instanceof Error ? error.message : String(error)) || 'unknown error';
  const key = `${location}\n${message}`;
  const now = Date.now();
  if (now - (lastReported.get(key) ?? 0) < REPEAT_WINDOW_MS) return;
  lastReported.set(key, now);

  call('/api/discord/errors', {
    method: 'POST',
    body: { location, message, stack: error instanceof Error ? error.stack : null, discordUserId },
  }).catch(() => {});
}

module.exports = {
  acknowledgeMarkers,
  actOnTaskReminder,
  acknowledgePins,
  addTodo,
  acknowledgeMessages,
  askClaude,
  clearStaged,
  completeTodo,
  createLinkCode,
  getLinkStatus,
  listApprovedMarkers,
  listDmReminders,
  listQueuedMessages,
  listReminders,
  listStalePins,
  listTodos,
  notADate,
  noteClaudeMessages,
  releaseDmReminders,
  removeTodo,
  uncompleteTodo,
  setTodoPublic,
  reportError,
  reportUsage,
  setMarkerPreference,
  setReminder,
  stageLog,
};
