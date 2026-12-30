const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  GatewayIntentBits,
  InteractionContextType,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  UserSelectMenuBuilder,
} = require('discord.js');

const config = require('./config');
const api = require('./api');
const { activityOf, collectLogLines, isLogLine, isMarker, markerDayOffset, markerTime, mergeRepeats, repeatRuns, sameTime } = require('./log-lines');
const { boundaryText, capWarning, chunkLines, eventSources, profileText, stageText } = require('./reply');
const {
  ACCESS_HIDE_ID,
  ACCESS_PRIVATE_ID,
  ACCESS_PUBLIC_ID,
  ACCESS_SEE_ID,
  CHANNEL_ACCESS_PREFIX,
  accessSummary,
  adminNote,
  diffSelection,
  hideLine,
  randomRoleName,
  roleLine,
  seeLine,
} = require('./channel-access');
const { createReminders, formatLength, parseLength } = require('./remind');

// en-CA formats as YYYY-MM-DD, the shape the calendar wants.
function dateStrInZone(date, timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

// The app reads links without a zone in its own, America/Los_Angeles.
const FALLBACK_TIMEZONE = 'America/Los_Angeles';

// 12-hour with am/pm, e.g. 6:30pm, so no setting can misread it.
function shorthandTimeInZone(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.hour}:${parts.minute}${parts.dayPeriod.toLowerCase()}`;
}

const mergeOption = (option) =>
  option.setName('merge').setDescription('merge back-to-back lines with the same name into one event. defaults to true.');

const militaryOption = (option) =>
  option.setName('military').setDescription('read times with a leading 0 (like 0145) as 24h. defaults to true.');

const MAX_LOOKBACK = 50000;

const lookbackOption = (option) =>
  option
    .setName('lookback')
    .setDescription(`how many messages to look back through. defaults to ${config.maxMessages}.`)
    .setMinValue(1)
    .setMaxValue(MAX_LOOKBACK);

const lookbackOf = (interaction) => interaction.options.getInteger('lookback') ?? config.maxMessages;

const remindCommand = (kind, description) =>
  new SlashCommandBuilder()
    .setName(`remind-${kind}`)
    .setDescription(description)
    // Pings go to the channel it was set in, so a server channel.
    .setContexts(InteractionContextType.Guild)
    .addStringOption((option) =>
      option
        .setName('length')
        .setDescription('how long to wait like 1d, 2h, or 1hr30m; "off" turns it off!')
        .setRequired(true)
        .setMaxLength(20),
    )
    .addBooleanOption((option) =>
      option.setName('persistent').setDescription(`keep pinging every length until you ${kind}, defaults to true`),
    );

const commands = [
  new SlashCommandBuilder()
    .setName('link')
    .setDescription('get a code to connect this discord account to your trackurtime account'),
  new SlashCommandBuilder()
    .setName('profile')
    .setDescription('show your linked account, timezone and reminder settings'),
  new SlashCommandBuilder()
    .setName('marker')
    .setDescription('choose whether a --- gets posted here after you approve a staged log')
    .addBooleanOption((option) =>
      option.setName('on').setDescription('true to post the marker, false to leave the channel alone').setRequired(true),
    ),
  new SlashCommandBuilder()
    .setName('delete-marker')
    .setDescription("delete the newest --- in this channel, so the next /fetch reads past it")
    .addIntegerOption(lookbackOption),
  new SlashCommandBuilder()
    .setName('log')
    .setDescription('post a log line for something you just finished, stamped with the current time')
    .addStringOption((option) =>
      option.setName('name').setDescription('what you just finished').setRequired(true).setMaxLength(200),
    ),
  new SlashCommandBuilder()
    .setName('manual-fetch')
    .setDescription('print your log lines since the last --- marker, without staging them')
    .addStringOption((option) =>
      option
        .setName('date')
        .setDescription('day to date the output with (YYYY-MM-DD). defaults to the day you posted it.'),
    )
    .addBooleanOption(mergeOption)
    .addIntegerOption(lookbackOption),
  new SlashCommandBuilder()
    .setName('fetch')
    .setDescription('grab your log lines since the last --- marker and stage them in trackurtime')
    .addStringOption((option) =>
      option
        .setName('date')
        .setDescription('day the log belongs to (YYYY-MM-DD). defaults to the day you posted it.'),
    )
    .addBooleanOption(mergeOption)
    .addBooleanOption(militaryOption)
    .addIntegerOption(lookbackOption),
  new SlashCommandBuilder()
    .setName('debug-fetch')
    .setDescription("list the events anyone's log lines would make, without staging them")
    // Admins only, and only in servers: a permission default means nothing in DMs.
    .setDefaultMemberPermissions(0)
    .setContexts(InteractionContextType.Guild)
    .addStringOption((option) =>
      option.setName('date').setDescription('day the log belongs to (YYYY-MM-DD). defaults to the day it was posted.'),
    )
    .addBooleanOption(mergeOption)
    .addBooleanOption(militaryOption)
    .addUserOption((option) =>
      option.setName('user').setDescription("whose lines to read. defaults to everyone's."),
    )
    .addIntegerOption(lookbackOption),
  new SlashCommandBuilder()
    .setName('clear')
    .setDescription('throw away the events you have staged but not approved yet'),
  new SlashCommandBuilder()
    .setName('channel-access')
    .setDescription('choose who in the server can see this channel')
    // Editing a channel's visibility is a moderation power, so it defaults to
    // people with Manage Channels. A server admin can open it up per channel
    // or per member in Server Settings → Integrations, e.g. so each person
    // can run it in their own log channel. Overwrites only exist in guilds.
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .setContexts(InteractionContextType.Guild)
    .addStringOption((option) =>
      option
        .setName('role-name')
        .setDescription("name (or rename) this channel's viewer role — allowed people get it instead of one-off entries")
        .setMaxLength(100),
    ),
  remindCommand('log', "ping you in this channel whenever you go this long without logging"),
  remindCommand('fetch', 'ping you in this channel whenever you go this long without running fetch'),
].map((command) => command.toJSON());

const CLEAR_BUTTON_ID = 'clear-staged';

const clearButtonRow = () =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(CLEAR_BUTTON_ID).setLabel('clear staged events').setStyle(ButtonStyle.Secondary),
  );

// To the console, and to the admin page's error log.
function logError(location, error, discordUserId = null) {
  console.error(`${location} failed:`, error);
  api.reportError(location, error, discordUserId);
}

const client = new Client({
  // MessageContent is privileged: enable it on the bot's page in the Discord
  // developer portal, or /fetch reads every message as empty.
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
});


const PROGRESS_EVERY = 1000;

const STOP_SCAN_PREFIX = 'stop-scan:';

// Scans in flight, by the id of the command that started them.
const activeScans = new Map();

// Called after each page; fires only on whole thousands short of the cap.
async function reportProgress(control, scanned, maxMessages) {
  if (control && scanned % PROGRESS_EVERY === 0 && scanned < maxMessages) await control.progress(scanned);
}

/** Progress notes on the deferred reply, with a button to stop the scan early. */
function scanControl(interaction) {
  const scan = { stopped: false };
  activeScans.set(interaction.id, scan);
  let shown = false;
  const stopRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(STOP_SCAN_PREFIX + interaction.id).setLabel('stop').setStyle(ButtonStyle.Danger),
  );

  return {
    stopped: () => scan.stopped,
    async progress(scanned) {
      shown = true;
      await interaction
        .editReply({ content: `looking back ${scanned.toLocaleString('en-US')} messages...`, components: [stopRow] })
        .catch(() => {});
    },
    // Final replies that are bare strings would otherwise keep the button.
    async finish() {
      activeScans.delete(interaction.id);
      if (shown) await interaction.editReply({ components: [] }).catch(() => {});
    },
  };
}

async function handleStopScanButton(interaction) {
  const scan = activeScans.get(interaction.customId.slice(STOP_SCAN_PREFIX.length));
  if (scan) scan.stopped = true;
  await interaction.update({ content: 'stopping...', components: [] }).catch(() => {});
}

/**
 * Pulls channel history newest-first, a page at a time, stopping as soon as
 * the scraper has seen a marker — the "dynamic lookback" the feature needs, so
 * a short day costs one request and a long gap keeps expanding up to the cap.
 * A `time .` just after the marker keeps it going until the line it repeats.
 *
 * `hitCap` distinguishes the two ways this ends without a marker: the search
 * ran out of budget (there may well be more log above) or it ran out of
 * channel. Only the first is worth warning about. `stopped` means someone
 * pressed stop, which keeps what was read so far.
 */
async function scrapeLogLines(channel, userId, control, maxMessages = config.maxMessages) {
  try {
    return await scanLogLines(channel, userId, control, maxMessages);
  } finally {
    await control?.finish();
  }
}

// A /log line is the bot's reply, but it belongs to whoever ran it.
function authorOf(message) {
  const byBot = message.author.id === client.user.id;
  const viaLog = byBot && Boolean(message.interactionMetadata);
  return {
    authorId: viaLog ? message.interactionMetadata.user.id : message.author.id,
    viaLog,
    fromBot: byBot && !viaLog,
  };
}

async function scanLogLines(channel, userId, control, maxMessages) {
  const collected = [];
  let before;
  let reachedChannelStart = false;
  let stopped = false;

  while (collected.length < maxMessages) {
    const limit = Math.min(100, maxMessages - collected.length);
    const page = await channel.messages.fetch({ limit, ...(before ? { before } : {}) });
    if (page.size === 0) {
      reachedChannelStart = true;
      break;
    }

    for (const message of page.values()) {
      collected.push({
        id: message.id,
        url: message.url,
        content: message.content,
        ...authorOf(message),
        createdAt: message.createdAt,
      });
      before = message.id;
    }

    const result = collectLogLines(collected, userId);
    if (result.markerFound && !result.unresolved) return { ...result, messagesScanned: collected.length, hitCap: false, stopped: false };
    if (page.size < limit) {
      reachedChannelStart = true;
      break;
    }
    if (control?.stopped()) {
      stopped = true;
      break;
    }
    await reportProgress(control, collected.length, maxMessages);
  }

  const result = collectLogLines(collected, userId);
  return {
    ...result,
    messagesScanned: collected.length,
    hitCap: !result.markerFound && !reachedChannelStart && !stopped,
    stopped,
  };
}

const REMIND_TEXT = {
  log: { what: 'logging', nudge: (length) => `no log in the last ${length}! time to log :>` },
  fetch: { what: 'running fetch', nudge: (length) => `no /fetch in the last ${length}! time to fetch :>` },
};

const reminders = createReminders((reminder) => {
  pingReminder(reminder).catch((error) => logError(`remind-${reminder.kind}`, error, reminder.userId));
});

// The app has the final say, so an unlink or a change made since is honoured.
async function pingReminder({ kind, userId, minutes, channelId, persistent, elapsed }) {
  const status = await api.getLinkStatus(userId);
  if (status.ok) {
    const current = status.linked ? status.reminders?.[kind] : null;
    if (!current) {
      reminders.clear(kind, userId);
      return;
    }
    if (current.minutes !== minutes || current.channelId !== channelId || current.persistent !== persistent) {
      reminders.set(kind, userId, current.minutes, current.channelId, current.persistent);
      return;
    }
  }

  const channel = await client.channels.fetch(channelId);
  await channel.send({
    content: `<@${userId}> ${REMIND_TEXT[kind].nudge(formatLength(elapsed))}`,
    allowedMentions: { users: [userId] },
  });
}

// Retries until the app answers: it may still be starting when the bot is.
async function loadReminders() {
  const result = await api.listReminders();
  if (!result.ok) {
    setTimeout(loadReminders, 30_000);
    return;
  }
  for (const { discordUserId, kind, minutes, channelId, persistent } of result.reminders) {
    reminders.set(kind, discordUserId, minutes, channelId, persistent);
  }
  console.log(`${result.reminders.length} reminders armed.`);
}

const handleRemind = (kind) => async (interaction) => {
  const parsed = parseLength(interaction.options.getString('length'));
  if (parsed.error) {
    await interaction.editReply(parsed.error);
    return;
  }

  const minutes = parsed.off ? null : parsed.minutes;
  const persistent = interaction.options.getBoolean('persistent') ?? true;
  const result = await api.setReminder(interaction.user.id, kind, minutes, interaction.channelId, persistent);
  if (!result.ok) {
    await interaction.editReply(
      result.error === 'not_linked'
        ? 'not linked yet, run `/link` first'
        : `could not reach trackurtime :( (error: ${result.error || result.status})`,
    );
    return;
  }

  if (minutes === null) {
    reminders.clear(kind, interaction.user.id);
    await interaction.editReply(`remind-${kind} timer off`);
    return;
  }

  reminders.set(kind, interaction.user.id, minutes, interaction.channelId, persistent);
  const length = formatLength(minutes);
  const what = REMIND_TEXT[kind].what;
  await interaction.editReply(
    `remind-${kind} timer set for ${length}! :>\n` +
      (persistent
        ? `i'll ping you here whenever you go ${length} without ${what}, and again every ${length} until you ${kind}`
        : `i'll ping you here once whenever you go ${length} without ${what}`),
  );
};

async function handleLink(interaction) {
  const result = await api.createLinkCode(interaction.user.id, interaction.user.tag);
  if (!result.ok) {
    await interaction.editReply(`could not reach trackurtime :( (error: ${result.error || result.status})`);
    return;
  }

  const relinkNote = result.currentUsername
    ? `\n\nthis discord account is currently linked to **${result.currentUsername}**, redeeming a new code replaces it!`
    : '';

  const settingsUrl = `${config.publicUrl}/settings`;
  await interaction.editReply(
    `[click here to link your account](${settingsUrl}?code=${result.code}), good for 15 minutes\n\n` +
      `or paste the code **${result.code}** into the Discord Bot section at ${settingsUrl}${relinkNote}`,
  );
}

async function handleProfile(interaction) {
  const status = await api.getLinkStatus(interaction.user.id);
  if (!status.ok) {
    await interaction.editReply(`could not reach trackurtime :( (error: ${status.error || status.status})`);
    return;
  }
  if (!status.linked) {
    await interaction.editReply('not linked yet, run `/link` to hook this up to trackurtime');
    return;
  }
  await interaction.editReply(profileText(status, interaction.user.username));
}

async function handleMarker(interaction) {
  const enabled = interaction.options.getBoolean('on');
  const result = await api.setMarkerPreference(interaction.user.id, enabled);

  if (!result.ok) {
    await interaction.editReply(
      result.error === 'not_linked'
        ? 'not linked yet, run `/link` first'
        : `could not reach trackurtime :( (error: ${result.error || result.status})`,
    );
    return;
  }

  await interaction.editReply(
    enabled
      ? 'ok, a `---` will be posted after you approve a staged log'
      : "ok, no more `---` after approving, you'll want to post your own",
  );
}

// Same lookback and author filter as /fetch, so it finds the marker /fetch would stop at.
async function findLatestMarker(channel, userId, control, maxMessages = config.maxMessages) {
  try {
    return await scanForMarker(channel, userId, control, maxMessages);
  } finally {
    await control?.finish();
  }
}

async function scanForMarker(channel, userId, control, maxMessages) {
  let before;
  let scanned = 0;
  while (scanned < maxMessages) {
    const limit = Math.min(100, maxMessages - scanned);
    const page = await channel.messages.fetch({ limit, ...(before ? { before } : {}) });
    for (const message of page.values()) {
      const { authorId, fromBot } = authorOf(message);
      const counts = authorId === userId || fromBot;
      if (counts && message.content.split(/\r?\n/).some(isMarker)) return { message, scanned };
      before = message.id;
      scanned += 1;
    }
    if (page.size < limit) break;
    if (control?.stopped()) return { message: null, scanned, stopped: true };
    await reportProgress(control, scanned, maxMessages);
  }
  return { message: null, scanned, stopped: false };
}

async function handleDeleteMarker(interaction) {
  const { message, scanned, stopped } = await findLatestMarker(
    interaction.channel,
    interaction.user.id,
    scanControl(interaction),
    lookbackOf(interaction),
  );
  if (!message) {
    await interaction.editReply(
      stopped
        ? `cancelled manually after ${scanned} messages without finding a \`---\``
        : `couldn't find a \`---\` in the last ${scanned} messages`,
    );
    return;
  }

  // The bot can only delete its own messages.
  if (message.author.id !== client.user.id) {
    await interaction.editReply(`the newest \`---\` is one you posted, so delete it yourself: ${message.url}`);
    return;
  }

  await message.delete();
  const posted = Math.floor(message.createdTimestamp / 1000);
  await interaction.editReply(`deleted the \`---\` from <t:${posted}:f>, the next \`/fetch\` will read past it`);
}

async function handleFetch(interaction) {
  const status = await api.getLinkStatus(interaction.user.id);
  if (!status.ok) {
    await interaction.editReply(`could not reach trackurtime :( (error: ${status.error || status.status})`);
    return;
  }
  if (!status.linked) {
    await interaction.editReply('not linked yet, run `/link` first');
    return;
  }

  const { lines: scraped, markerFound, marker, startAt, messagesScanned, hitCap, stopped } = await scrapeLogLines(
    interaction.channel,
    interaction.user.id,
    scanControl(interaction),
    lookbackOf(interaction),
  );
  const lines = (interaction.options.getBoolean('merge') ?? true) ? mergeRepeats(scraped) : scraped;

  if (lines.length === 0) {
    if (markerFound) reminders.reset('fetch', interaction.user.id);
    await interaction.editReply(
      (markerFound
        ? 'nothing new since the last `---`'
        : `couldn't find any log lines in the last ${messagesScanned} messages`) +
        capWarning(markerFound, hitCap, messagesScanned, stopped),
    );
    return;
  }

  const result = await api.stageLog({
    discordUserId: interaction.user.id,
    channelId: interaction.channelId,
    text: stageText(marker, lines),
    dateOverride: interaction.options.getString('date') || null,
    military: interaction.options.getBoolean('military') ?? true,
    // An instant. Which day it falls on is the app's call, using the timezone
    // recorded on the link — the bot serves several people and has no one zone.
    fallbackAt: startAt ? startAt.toISOString() : null,
    markerFound,
  });

  if (!result.ok) {
    await interaction.editReply(stageFailure(result));
    return;
  }
  reminders.reset('fetch', interaction.user.id);

  const boundary = boundaryText(marker, messagesScanned);
  const preview = lines.slice(0, 10).join('\n');
  const elided = lines.length > 10 ? `\n...and ${lines.length - 10} more` : '';

  await interaction.editReply({
    content:
      `staged **${result.count}** events on **${result.dateUsed}** (${result.timeZone}) ` +
        `for **${result.username}**, ${boundary}\n` +
        `approve them at ${config.publicUrl}/calendar/${result.dateUsed}` +
        (config.postMarker ? "\nthere will be a `---` posted here once you do :)" : '') +
        '\n\n' +
        '```\n' + `${preview}${elided}` + '\n```' +
        capWarning(markerFound, hitCap, messagesScanned, stopped),
    components: [clearButtonRow()],
  });
}

function stageFailure(result) {
  if (result.error === 'pending_exists') {
    return (
      'you already have staged events waiting. approve them at ' +
      `${config.publicUrl}, or run \`/clear\` to throw them away and then fetch again`
    );
  }
  return result.error === 'not_linked'
    ? 'not linked yet, run `/link` first'
    : `couldn't stage that :( ${result.error || result.status}`;
}

// "YYYY-MM-DD HH:MM" in the given zone.
function wallClock(iso, timeZone) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

function eventLine(event, timeZone) {
  const start = wallClock(event.start, timeZone);
  const end = wallClock(event.end, timeZone);
  // Only repeat the date when the event crosses midnight.
  const endShown = end.slice(0, 10) === start.slice(0, 10) ? end.slice(11) : end;
  return `${start} → ${endShown}  ${event.title}` + (event.tag ? `  #${event.tag}` : '');
}

// Like /fetch, but from any author (or all of them), and only lists the events
// it would make so the scheduling can be checked. Nothing is staged.
async function handleDebugFetch(interaction) {
  const target = interaction.options.getUser('user');
  const { lines: scraped, sources, markerFound, marker, markerMessage, startAt, messagesScanned, hitCap, stopped } = await scrapeLogLines(
    interaction.channel,
    target ? target.id : null,
    scanControl(interaction),
    lookbackOf(interaction),
  );
  const runs = (interaction.options.getBoolean('merge') ?? true) ? repeatRuns(scraped) : scraped.map((_, i) => [i]);
  const lines = runs.map((run) => scraped[run.at(-1)]);
  const runSources = runs.map((run) => [...new Set(run.map((i) => sources[i]))]);
  const warning = capWarning(markerFound, hitCap, messagesScanned, stopped);
  const source = target ? `<@${target.id}>'s lines` : "everyone's lines";

  const markerLink = markerMessage ? `\n[the \`---\` it stopped at](${markerMessage.url})` : '';

  if (lines.length === 0) {
    await interaction.editReply({
      content:
        (markerFound
          ? `none of ${source} since the last \`---\``
          : `couldn't find any of ${source} in the last ${messagesScanned} messages`) +
        markerLink +
        warning,
      flags: MessageFlags.SuppressEmbeds,
    });
    return;
  }

  const result = await api.stageLog({
    discordUserId: interaction.user.id,
    channelId: interaction.channelId,
    text: stageText(marker, lines),
    dateOverride: interaction.options.getString('date') || null,
    military: interaction.options.getBoolean('military') ?? true,
    fallbackAt: startAt ? startAt.toISOString() : null,
    markerFound,
    dryRun: true,
  });

  if (!result.ok) {
    await interaction.editReply(stageFailure(result));
    return;
  }

  const boundary = boundaryText(marker, messagesScanned);
  const events = result.events || [];

  await interaction.editReply({
    content:
      `**${events.length}** events from **${lines.length}** of ${source} ${boundary}, ` +
      `on **${result.dateUsed}** (${result.timeZone}), nothing was staged` +
      markerLink +
      warning,
    flags: MessageFlags.SuppressEmbeds,
  });

  const linked = eventSources(events, lines, runSources).map(
    (messages, i) =>
      inlineCode(eventLine(events[i], result.timeZone)) + messages.map((message) => ` [msg](${message.url})`).join(''),
  );
  for (const chunk of chunkLines(linked, 1900)) {
    await interaction.followUp({
      content: chunk.join('\n'),
      flags: MessageFlags.Ephemeral | MessageFlags.SuppressEmbeds,
    });
  }

  const warnings = result.warnings || [];
  for (const chunk of chunkLines(warnings, 1900)) {
    await interaction.followUp({ content: '```\n' + chunk.join('\n') + '\n```', flags: MessageFlags.Ephemeral });
  }
}

function inlineCode(text) {
  return text.includes('`') ? `\`\` ${text} \`\`` : `\`${text}\``;
}

async function clearStaged(discordUserId) {
  const result = await api.clearStaged(discordUserId);
  if (!result.ok) {
    return result.error === 'not_linked'
      ? 'not linked yet, run `/link` first'
      : `could not reach trackurtime :( (error: ${result.error || result.status})`;
  }
  return result.count === 0
    ? 'nothing staged, nothing to clear'
    : `cleared **${result.count}** staged events from **${result.username}**`;
}

async function handleClear(interaction) {
  await interaction.editReply(await clearStaged(interaction.user.id));
}

// /log's reply is public so it lands in the channel as a log line; anything
// else it has to say swaps that for a private message.
async function replyPrivately(interaction, content) {
  await interaction.deleteReply().catch(() => {});
  await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
}

async function handleLog(interaction) {
  const name = interaction.options.getString('name').trim();
  const status = await api.getLinkStatus(interaction.user.id);
  if (!status.ok) {
    await replyPrivately(interaction, `could not reach trackurtime :( (error: ${status.error || status.status})`);
    return;
  }
  if (!status.linked) {
    await replyPrivately(interaction, 'not linked yet, run `/link` first so i know your timezone');
    return;
  }

  const line = `${shorthandTimeInZone(new Date(), status.timeZone || FALLBACK_TIMEZONE)} ${name}`;
  if (!isLogLine(line)) {
    await replyPrivately(interaction, "that doesn't make a log line, try another name");
    return;
  }

  // Each line's time is when that activity ended, so logging the same thing
  // twice in a row means it was still going: drop the older line and let this
  // one cover both. Only the bot's own /log messages get deleted.
  const { latest } = await scrapeLogLines(interaction.channel, interaction.user.id);
  const sameName = latest && activityOf(latest.line) === activityOf(line);
  if (sameName && latest.message.viaLog) {
    await interaction.channel.messages.delete(latest.message.id).catch((error) => {
      console.error('Could not delete the previous /log line:', error.message);
    });
  }

  const posted = await interaction.editReply(line);
  reminders.reset('log', interaction.user.id, interaction.channelId);

  // A time is read as the next time that clock reading comes round, so a
  // repeat lands a full day after the line before it.
  if (latest && !sameName && sameTime(latest.line, line)) {
    // Only the bot can delete its own lines, so it offers to. A line they
    // typed themselves they can delete as usual.
    const buttons = [
      ...(latest.message.viaLog ? [deleteLogButton(latest.message.id, `delete earlier (${latest.line})`)] : []),
      deleteLogButton(posted.id, `delete this one (${line})`),
    ];
    await interaction.followUp({
      content: `:warning: your last line (\`${latest.line}\`) has the same time, so this one will be read as 24 hours later`,
      components: [new ActionRowBuilder().addComponents(buttons)],
      flags: MessageFlags.Ephemeral,
    });
  }
}

const DELETE_LOG_PREFIX = 'delete-log:';

const deleteLogButton = (messageId, label) =>
  new ButtonBuilder()
    .setCustomId(`${DELETE_LOG_PREFIX}${messageId}`)
    .setLabel(label.slice(0, 80))
    .setStyle(ButtonStyle.Secondary);

async function handleDeleteLogButton(interaction) {
  await interaction.deferUpdate();
  const messageId = interaction.customId.slice(DELETE_LOG_PREFIX.length);
  try {
    const message = await interaction.channel.messages.fetch(messageId).catch(() => null);
    // Only a /log line, and only one the presser made.
    const deletable =
      message &&
      message.author.id === client.user.id &&
      message.interactionMetadata?.user.id === interaction.user.id;
    if (deletable) await message.delete();
    await interaction.editReply({
      content: !message
        ? 'that line is already gone'
        : deletable
          ? `deleted \`${message.content}\``
          : "that's not one of your /log lines, so i left it",
      components: [],
    });
  } catch (error) {
    logError('delete-log button', error, interaction.user.id);
    await interaction
      .followUp({ content: 'something broke :( check the bot logs', flags: MessageFlags.Ephemeral })
      .catch(() => {});
  }
}

// A header the calendar's own paste form understands: it reads the date off
// the line above the separator, so the printed block carries its day with it.
// A timed marker is kept so the paste form starts at its time too.
function dateHeader(dateStr, marker) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return [`log — ${month}/${day}/${year}`, marker && markerTime(marker) ? marker : '---'];
}

function minutesInZone(date, timeZone) {
  const [hour, minute] = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(date)
    .split(':')
    .map(Number);
  return hour * 60 + minute;
}

function shiftDateStr(dateStr, days) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

async function handleManualFetch(interaction) {
  const { lines: scraped, markerFound, marker, messagesScanned, hitCap, startAt, stopped } = await scrapeLogLines(
    interaction.channel,
    interaction.user.id,
    scanControl(interaction),
    lookbackOf(interaction),
  );
  const lines = (interaction.options.getBoolean('merge') ?? true) ? mergeRepeats(scraped) : scraped;

  const warning = capWarning(markerFound, hitCap, messagesScanned, stopped);

  if (lines.length === 0) {
    await interaction.editReply(
      (markerFound
        ? 'nothing new since the last `---`'
        : `couldn't find any log lines in the last ${messagesScanned} messages`) + warning,
    );
    return;
  }

  const boundary = boundaryText(marker, messagesScanned);

  // Same zone /fetch would have used, so the printed day matches what staging
  // would have picked. Unlinked, there is no zone and no default.
  const status = await api.getLinkStatus(interaction.user.id);
  const zone = status.ok ? status.timeZone : null;
  // The header dates the marker's time, which can be the day before it was posted.
  const dateStr =
    interaction.options.getString('date') ||
    (startAt && zone
      ? shiftDateStr(dateStrInZone(startAt, zone), marker ? markerDayOffset(marker, minutesInZone(startAt, zone)) : 0)
      : null);

  const body = dateStr ? [...dateHeader(dateStr, marker), ...lines] : lines;
  // Room for the code fences and the trailing newline inside the 2000 budget.
  const chunks = chunkLines(body, 1900);

  await interaction.editReply(
    `**${lines.length}** lines ${boundary}` +
      (dateStr ? `, dated **${dateStr}**` : '') +
      ', note: nothing was staged' +
      warning,
  );

  for (const chunk of chunks) {
    await interaction.followUp({
      content: '```\n' + chunk.join('\n') + '\n```',
      flags: MessageFlags.Ephemeral,
    });
  }
}

/**
 * The two pickers and the state button under the /channel-access reply.
 * Each picker opens pre-filled with its current list, so editing the chips
 * IS the interface: what you submit replaces the list. The button shows
 * the one state change that makes sense right now.
 */
const channelAccessRows = (state) => [
  new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder()
      .setCustomId(ACCESS_SEE_ID)
      .setPlaceholder('share with… (pick who can see it)')
      .setMinValues(0)
      .setMaxValues(25)
      .setDefaultUsers(state.allowedIds.slice(0, 25)),
  ),
  new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder()
      .setCustomId(ACCESS_HIDE_ID)
      .setPlaceholder('block… (pick who can never see it)')
      .setMinValues(0)
      .setMaxValues(25)
      .setDefaultUsers(state.deniedIds.slice(0, 25)),
  ),
  new ActionRowBuilder().addComponents(
    state.everyoneHidden
      ? new ButtonBuilder()
          .setCustomId(ACCESS_PUBLIC_ID)
          .setLabel('🌐 make it public')
          .setStyle(ButtonStyle.Secondary)
      : new ButtonBuilder()
          .setCustomId(ACCESS_PRIVATE_ID)
          .setLabel('🔒 make it private')
          .setStyle(ButtonStyle.Secondary),
  ),
];

/** Reads the channel's overwrites into the plain shape the UI works from. */
function channelAccessState(channel, callerId, botId) {
  const everyoneId = channel.guild.roles.everyone.id;
  const viewerRoleIds = new Set(viewerRolesOf(channel).map((role) => role.id));
  const allowedIds = [];
  const deniedIds = [];
  const allowed = [];
  const denied = [];
  let everyoneHidden = false;

  for (const overwrite of channel.permissionOverwrites.cache.values()) {
    const views = overwrite.allow.has(PermissionFlagsBits.ViewChannel);
    const hides = overwrite.deny.has(PermissionFlagsBits.ViewChannel);
    if (overwrite.id === everyoneId) {
      everyoneHidden = hides;
      continue;
    }
    if (!views && !hides) continue;
    if (overwrite.type === OverwriteType.Member) {
      // The caller and the bot are implicit viewers, so their own entries
      // stay out of the editable lists.
      if (overwrite.id === callerId || overwrite.id === botId) continue;
      (views ? allowedIds : deniedIds).push(overwrite.id);
      (views ? allowed : denied).push(`<@${overwrite.id}>`);
    } else if (!viewerRoleIds.has(overwrite.id)) {
      // The viewer role is machinery; other roles someone granted by hand
      // still deserve a mention in the summary.
      (views ? allowed : denied).push(`<@&${overwrite.id}>`);
    }
  }

  return { everyoneHidden, allowedIds, deniedIds, allowed, denied };
}

// Editing overwrites takes Manage Roles (shown as "Manage Permissions" on a
// channel) on top of seeing the channel at all.
const botCanManage = (channel) =>
  channel
    .permissionsFor(channel.guild.members.me)
    .has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageRoles]);

/**
 * A "forget" clears the ViewChannel bits; when nothing else is left in the
 * overwrite, the whole row goes too, so the channel's permission list in
 * Discord doesn't fill up with empty entries.
 */
async function dropEmptyOverwrite(channel, id) {
  const overwrite = channel.permissionOverwrites.cache.get(id);
  if (overwrite && overwrite.allow.bitfield === 0n && overwrite.deny.bitfield === 0n) {
    await overwrite.delete().catch(() => {});
  }
}

/**
 * The channel's viewer-role candidates: ordinary roles the channel grants
 * ViewChannel to. The bot keeps no state of its own, so "the viewer role" is
 * read off the channel every time — exactly one candidate means it's that
 * one; none or several and the role features stand back.
 */
function viewerRolesOf(channel) {
  const everyoneId = channel.guild.roles.everyone.id;
  const roles = [];
  for (const overwrite of channel.permissionOverwrites.cache.values()) {
    if (overwrite.type !== OverwriteType.Role || overwrite.id === everyoneId) continue;
    if (!overwrite.allow.has(PermissionFlagsBits.ViewChannel)) continue;
    const role = channel.guild.roles.cache.get(overwrite.id);
    // A managed role belongs to an integration and can't be handed out.
    if (role && !role.managed) roles.push(role);
  }
  return roles;
}

/** A new role, granted view access on the channel, ready to hand out. */
async function createViewerRole(channel, name) {
  const role = await channel.guild.roles.create({
    name,
    permissions: [],
    reason: 'viewer role created via /channel-access',
  });
  await channel.permissionOverwrites.edit(role, { ViewChannel: true });
  return role;
}

/** Creates or renames the channel's viewer role; returns the line to show. */
async function ensureViewerRole(channel, name) {
  const roles = viewerRolesOf(channel);
  if (roles.length > 1) {
    return roleLine('ambiguous', name, roles.map((role) => `**${role.name}**`).join(', '));
  }
  if (roles.length === 1) {
    const oldName = roles[0].name;
    if (oldName !== name) await roles[0].setName(name, 'renamed via /channel-access');
    return roleLine('renamed', name, oldName);
  }
  await createViewerRole(channel, name);
  return roleLine('created', name);
}

const ROLE_TROUBLE =
  "\ncouldn't touch the viewer role for some of that — my role has to sit above it in Server Settings → Roles";

async function handleChannelAccess(interaction) {
  const channel = interaction.channel;
  if (!channel?.permissionOverwrites) {
    await interaction.editReply('this only works in a regular server channel, not a thread or DM');
    return;
  }
  if (!botCanManage(channel)) {
    await interaction.editReply(
      "i can't edit this channel's permissions — give my role **Manage Permissions** (Manage Roles) on this channel first",
    );
    return;
  }

  let note = '';
  const roleName = interaction.options.getString('role-name')?.trim();
  if (roleName) {
    // Creating or renaming a role is a server-level act, not a channel one,
    // so it needs the guild-wide permission, not just the channel override.
    if (!interaction.guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles)) {
      await interaction.editReply(
        'naming a viewer role needs me to have the server-wide **Manage Roles** permission, not just this channel\'s',
      );
      return;
    }
    try {
      note = await ensureViewerRole(channel, roleName);
    } catch (error) {
      logError('/channel-access role-name', error, interaction.user.id);
      note = ROLE_TROUBLE;
    }
  }

  const state = channelAccessState(channel, interaction.user.id, interaction.guild.members.me.id);
  await interaction.editReply({
    content: accessSummary(state) + note,
    components: channelAccessRows(state),
    allowedMentions: { parse: [] },
  });
}

/** An edit to one of the /channel-access lists, or its state button. */
async function handleChannelAccessComponent(interaction) {
  await interaction.deferUpdate();
  const channel = interaction.channel;
  const me = interaction.guild?.members.me;

  if (!channel?.permissionOverwrites || !me || !botCanManage(channel)) {
    await interaction
      .editReply({
        content:
          "i can't edit this channel's permissions anymore — give my role **Manage Permissions** (Manage Roles) on this channel and run `/channel-access` again",
        components: [],
      })
      .catch(() => {});
    return;
  }

  const action = interaction.customId.slice(CHANNEL_ACCESS_PREFIX.length);
  const everyone = channel.guild.roles.everyone;
  const callerId = interaction.user.id;
  let note = '';

  if (action === 'private') {
    // The caller and the bot keep their view first, or denying @everyone
    // would lock the caller out of their own channel and blind /fetch.
    await channel.permissionOverwrites.edit(callerId, { ViewChannel: true });
    await channel.permissionOverwrites.edit(me.id, { ViewChannel: true });
    await channel.permissionOverwrites.edit(everyone, { ViewChannel: false });
    note = '\n\n🔒 done — now only you, your shared list, me and admins can see it';
  } else if (action === 'public') {
    await channel.permissionOverwrites.edit(everyone, { ViewChannel: null });
    await dropEmptyOverwrite(channel, everyone.id);
    note = "\n\n🌐 done — the whole server can see it again (blocked people still can't)";
  } else if (action === 'see' || action === 'hide') {
    const state = channelAccessState(channel, callerId, me.id);
    const current = action === 'see' ? state.allowedIds : state.deniedIds;
    const { add, remove, skipped } = diffSelection(current, interaction.values, { callerId, botId: me.id });
    const touched = [...add, ...remove];
    const members = touched.length > 0 ? await interaction.guild.members.fetch({ user: touched }) : new Map();

    // Everyone on the "can always see it" list also holds the viewer role,
    // the list's visible name on their profiles; the personal allow entry
    // underneath is what the pickers read back. The first addition sets the
    // role up by itself, named a random nine-digit number until its owner
    // renames it; if the role can't be made (say the bot lacks the
    // server-wide Manage Roles), the entries alone still do the job.
    const candidates = viewerRolesOf(channel);
    let viewerRole = candidates.length === 1 ? candidates[0] : null;
    let autoNote = '';
    if (action === 'see' && add.length > 0 && candidates.length === 0) {
      try {
        viewerRole = await createViewerRole(channel, randomRoleName());
        autoNote = roleLine('auto', viewerRole.name);
      } catch (error) {
        logError('channel-access auto role', error, callerId);
      }
    }

    let roleTrouble = false;
    const setRole = async (member, on) => {
      if (!viewerRole || !member || member.roles.cache.has(viewerRole.id) === on) return;
      await member.roles[on ? 'add' : 'remove'](viewerRole, 'via /channel-access').catch(() => {
        roleTrouble = true;
      });
    };

    for (const id of touched) {
      const member = members.get(id);
      // Someone who has left the server can still be edited by id; the
      // explicit type tells Discord it's a member, not a role.
      const target = member ?? id;
      const typeHint = member ? undefined : { type: OverwriteType.Member };
      const adding = add.includes(id);
      if (action === 'see') {
        if (adding) {
          // ViewChannel: true also clears a leftover deny, so adding
          // someone to this list un-hides them in the same stroke.
          await channel.permissionOverwrites.edit(target, { ViewChannel: true }, typeHint);
          await setRole(member, true);
        } else {
          await channel.permissionOverwrites.edit(target, { ViewChannel: null }, typeHint);
          await dropEmptyOverwrite(channel, id);
          await setRole(member, false);
        }
      } else if (adding) {
        // Hiding beats allowing: the deny replaces any allow, role included.
        await channel.permissionOverwrites.edit(target, { ViewChannel: false }, typeHint);
        await setRole(member, false);
      } else {
        await channel.permissionOverwrites.edit(target, { ViewChannel: null }, typeHint);
        await dropEmptyOverwrite(channel, id);
      }
    }

    const addMentions = add.map((id) => `<@${id}>`);
    const removeMentions = remove.map((id) => `<@${id}>`);
    if (action === 'see') {
      note = seeLine(addMentions, removeMentions, viewerRole ? viewerRole.name : null);
      if (add.length > 0 && !state.everyoneHidden) {
        note += '\n-# the channel is still public, so everyone can see it anyway — "make it private" turns your shared list into the only way in';
      }
    } else {
      note = hideLine(addMentions, removeMentions, skipped.length);
      const admins = add
        .map((id) => members.get(id))
        .filter((member) => member && member.permissions.has(PermissionFlagsBits.Administrator))
        .map((member) => `**${member.displayName}**`);
      note += adminNote(admins);
    }
    note += autoNote;
    if (roleTrouble) note += ROLE_TROUBLE;
  }

  const after = channelAccessState(channel, callerId, me.id);
  await interaction.editReply({
    content: accessSummary(after) + note,
    components: channelAccessRows(after),
    allowedMentions: { parse: [] },
  });
}

const handlers = {
  link: handleLink,
  profile: handleProfile,
  fetch: handleFetch,
  marker: handleMarker,
  'manual-fetch': handleManualFetch,
  'debug-fetch': handleDebugFetch,
  clear: handleClear,
  'delete-marker': handleDeleteMarker,
  'channel-access': handleChannelAccess,
  log: handleLog,
  'remind-log': handleRemind('log'),
  'remind-fetch': handleRemind('fetch'),
};

// Commands whose reply is meant for the channel rather than just the caller.
const publicCommands = new Set(['log']);

// The button under a /fetch reply. Ephemeral, so only the person who fetched
// can press it; the reply loses the button once used.
async function handleClearButton(interaction) {
  await interaction.deferUpdate();
  try {
    const message = await clearStaged(interaction.user.id);
    await interaction.editReply({ components: [] });
    await interaction.followUp({ content: message, flags: MessageFlags.Ephemeral });
  } catch (error) {
    logError('clear button', error, interaction.user.id);
    await interaction
      .followUp({ content: 'something broke :( check the bot logs', flags: MessageFlags.Ephemeral })
      .catch(() => {});
  }
}

client.on('interactionCreate', async (interaction) => {
  if (interaction.isButton() && interaction.customId.startsWith(STOP_SCAN_PREFIX)) {
    await handleStopScanButton(interaction);
    return;
  }
  if (interaction.isButton() && interaction.customId === CLEAR_BUTTON_ID) {
    api.reportUsage(interaction.user.id, 'clear-button');
    await handleClearButton(interaction);
    return;
  }
  if (interaction.isButton() && interaction.customId.startsWith(DELETE_LOG_PREFIX)) {
    api.reportUsage(interaction.user.id, 'delete-log-button');
    await handleDeleteLogButton(interaction);
    return;
  }
  if (
    (interaction.isButton() || interaction.isUserSelectMenu()) &&
    interaction.customId.startsWith(CHANNEL_ACCESS_PREFIX)
  ) {
    api.reportUsage(interaction.user.id, interaction.customId.replace(':', '-'));
    try {
      await handleChannelAccessComponent(interaction);
    } catch (error) {
      logError('channel-access component', error, interaction.user.id);
      await interaction
        .followUp({ content: 'something broke :( check the bot logs', flags: MessageFlags.Ephemeral })
        .catch(() => {});
    }
    return;
  }
  if (!interaction.isChatInputCommand()) return;
  const handler = handlers[interaction.commandName];
  if (!handler) return;

  // Discord allows 3 seconds to acknowledge, so this goes first. Replies are
  // ephemeral by default: a link code is a secret, and someone else's staged
  // day is nobody's business in a shared channel.
  const isPublic = publicCommands.has(interaction.commandName);
  try {
    await interaction.deferReply(isPublic ? {} : { flags: MessageFlags.Ephemeral });
  } catch (error) {
    // Too late to say anything: Discord already shows "did not respond".
    logError(`/${interaction.commandName} (acknowledge)`, error, interaction.user.id);
    return;
  }

  api.reportUsage(
    interaction.user.id,
    interaction.commandName,
    interaction.options.data.map((option) => option.name),
  );

  try {
    await handler(interaction);
  } catch (error) {
    logError(`/${interaction.commandName}`, error, interaction.user.id);
    const message = 'something broke :( check the bot logs';
    await (isPublic ? replyPrivately(interaction, message) : interaction.editReply(message)).catch(() => {});
  }
});

// A typed log line restarts that person's /remind-log timer; /log does it in handleLog.
client.on('messageCreate', (message) => {
  if (message.author.bot) return;
  const reminder = reminders.get('log', message.author.id);
  if (!reminder || reminder.channelId !== message.channelId) return;
  if (message.content.split(/\r?\n/).some(isLogLine)) {
    reminders.reset('log', message.author.id, message.channelId);
  }
});

/**
 * Posts the `---` for every batch the user has approved since the last check.
 *
 * Deliberately after approval rather than at stage time: a marker drawn under
 * a log that then gets discarded would hide those lines from the next /fetch
 * for good.
 */
async function postApprovedMarkers() {
  const result = await api.listApprovedMarkers();
  if (!result.ok || result.markers.length === 0) return;

  const posted = [];
  for (const marker of result.markers) {
    try {
      const channel = await client.channels.fetch(marker.discordChannelId);
      await channel.send('---');
      posted.push(marker.id);
    } catch (error) {
      // Left unacknowledged so the next poll retries it; the app drops rows
      // that stay stuck for a week.
      console.error(`Could not post marker in ${marker.discordChannelId}:`, error.message);
    }
  }

  await api.acknowledgeMarkers(posted);
}

client.once('clientReady', async (readyClient) => {
  // Registered globally rather than per guild, so the bot works the moment
  // it's added to another server.
  const rest = new REST().setToken(config.token);
  await rest.put(Routes.applicationCommands(readyClient.user.id), { body: commands });
  console.log(`Logged in as ${readyClient.user.tag}; ${commands.length} commands registered.`);

  await loadReminders();

  if (config.postMarker) {
    setInterval(() => {
      postApprovedMarkers().catch((error) => logError('marker poll', error));
    }, config.markerPollSeconds * 1000);
  }
});

// Node 20 exits on an unhandled rejection, which would take the bot offline
// over one failed reply.
process.on('unhandledRejection', (error) => logError('unhandled rejection', error));
client.on('error', (error) => logError('discord client', error));

client.login(config.token);
