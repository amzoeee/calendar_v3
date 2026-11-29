const config = require('./config');

// Well inside the 15 minutes Discord gives to answer a deferred command.
const TIMEOUT_MS = 15_000;

async function call(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`${config.apiUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${config.botSecret}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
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

const createLinkCode = (discordUserId, discordUsername) =>
  call('/api/discord/link', { method: 'POST', body: { discordUserId, discordUsername } });

const getLinkStatus = (discordUserId) =>
  call(`/api/discord/link?discordUserId=${encodeURIComponent(discordUserId)}`);

const stageLog = (payload) => call('/api/discord/stage', { method: 'POST', body: payload });

const clearStaged = (discordUserId) =>
  call('/api/discord/clear', { method: 'POST', body: { discordUserId } });

const setMarkerPreference = (discordUserId, enabled) =>
  call('/api/discord/marker-pref', { method: 'POST', body: { discordUserId, enabled } });

const listApprovedMarkers = () => call('/api/discord/markers');

const acknowledgeMarkers = (ids) => call('/api/discord/markers', { method: 'POST', body: { ids } });

// Fire-and-forget: a failed report must never affect the command itself.
const reportUsage = (discordUserId, command, options = []) =>
  call('/api/discord/usage', { method: 'POST', body: { discordUserId, command, options } }).catch(() => {});

module.exports = {
  acknowledgeMarkers,
  clearStaged,
  createLinkCode,
  getLinkStatus,
  listApprovedMarkers,
  reportUsage,
  setMarkerPreference,
  stageLog,
};
