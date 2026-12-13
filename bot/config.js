// Every knob the bot has, read once at startup so a missing one fails loudly
// here rather than halfway through someone's /fetch.
function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set. See .env.example.`);
  }
  return value;
}

const apiUrl = (process.env.CALENDAR_API_URL || 'http://app:4000').replace(/\/+$/, '');

module.exports = {
  token: required('DISCORD_BOT_TOKEN'),
  botSecret: required('DISCORD_BOT_SECRET'),

  // Where the bot reaches the calendar. Inside compose that's the app service
  // over the internal network; the public URL is only used for links it shows
  // people, which must be reachable from their browser.
  apiUrl,
  publicUrl: (process.env.CALENDAR_PUBLIC_URL || apiUrl).replace(/\/+$/, ''),

  // How far /fetch will expand its search before giving up on finding a
  // marker. Discord's history endpoint pages 100 messages at a time.
  maxMessages: Number(process.env.FETCH_MAX_MESSAGES || 10000),

  // Whether the bot drops a `---` in the channel once a staged batch is
  // approved, so the next /fetch stops there instead of re-reading what it
  // already took.
  postMarker: process.env.FETCH_POST_MARKER !== 'false',

  // How often the bot asks the app whether anything it staged has been
  // approved since. Approval happens in a browser, so there is nothing to
  // push the news back here.
  markerPollSeconds: Number(process.env.MARKER_POLL_SECONDS || 15),

  // How often the bot asks the app for pinned to-do lists that changed in the
  // web app, or crossed midnight. Changes made in Discord update it at once.
  todoPollSeconds: Number(process.env.TODO_POLL_SECONDS || 15),
  // How often the bot asks the app for messages Claude queued with the MCP
  // tool message_me_on_discord.
  messagePollSeconds: Number(process.env.MESSAGE_POLL_SECONDS || 15),
  // How often the bot asks the app for reminder DMs that are due.
  reminderPollSeconds: Number(process.env.REMINDER_POLL_SECONDS || 30),
};
