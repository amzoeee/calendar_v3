const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  GatewayIntentBits,
  InteractionContextType,
  MessageFlags,
  Partials,
  REST,
  Routes,
  SlashCommandBuilder,
} = require('discord.js');

const config = require('./config');
const api = require('./api');
const { activityOf, collectLogLines, isLogLine, isMarker, markerDayOffset, markerTime, mergeRepeats, repeatRuns, sameTime } = require('./log-lines');
const {
  boundaryText,
  capWarning,
  chunkLines,
  eventSources,
  claudeFailureText,
  claudeOffText,
  profileText,
  splitAnswer,
  stageText,
} = require('./reply');
const { createReminders, formatLength, parseLength } = require('./remind');
const { addFailureText, addedText, doneChoices, listText, matchChoices, splitTasks, uncompleteFailureText } = require('./todos');
const { createPinSync } = require('./todo-pins');
const { createTypedTodos } = require('./typed-todos');
const { createDmReminders } = require('./dm-reminders');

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

// /tdc, /tdr, /tdpublic and /tdprivate pick a task by number, with the open
// ones offered as you type.
const taskNumberOption = (description) => (option) =>
  option.setName('number').setDescription(description).setRequired(true).setMinValue(1).setAutocomplete(true);

const commands = [
  new SlashCommandBuilder()
    .setName('link')
    .setDescription('get a code to connect this discord account to trackurtime, and make this your home channel'),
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
  remindCommand('log', "ping you in this channel whenever you go this long without logging"),
  remindCommand('fetch', 'ping you in this channel whenever you go this long without running fetch'),
  new SlashCommandBuilder()
    .setName('tda')
    .setDescription('add a private task, like: essay fri 5pm !h #reading ~school; split several with ;')
    .addStringOption((option) =>
      option
        .setName('task')
        .setDescription('what to do, with any date, repeat, !h/!m/!l, #tags and ~board')
        .setRequired(true)
        .setMaxLength(500),
    ),
  new SlashCommandBuilder()
    .setName('tdc')
    .setDescription('complete a task by its number')
    .addIntegerOption(taskNumberOption('the task to complete')),
  new SlashCommandBuilder()
    .setName('tdr')
    .setDescription('remove a task by its number, without completing it')
    .addIntegerOption(taskNumberOption('the task to remove')),
  new SlashCommandBuilder()
    .setName('tdu')
    .setDescription('put back a task you completed today, by its letter, or the latest one')
    .addStringOption((option) =>
      option.setName('letter').setDescription('the letter next to it in your list').setMaxLength(2).setAutocomplete(true),
    ),
  new SlashCommandBuilder().setName('tdl').setDescription('show your whole to-do list, only you see it'),
  new SlashCommandBuilder()
    .setName('tdpublic')
    .setDescription("show a task in your home channel's pinned list")
    .addIntegerOption(taskNumberOption('the task to make public')),
  new SlashCommandBuilder()
    .setName('tdprivate')
    .setDescription("keep a task out of your home channel's pinned list")
    .addIntegerOption(taskNumberOption('the task to make private')),
  new SlashCommandBuilder()
    .setName('claude')
    .setDescription('ask Claude about your tasks, time and calendar, or have it change them')
    .addStringOption((option) =>
      option
        .setName('ask')
        .setDescription('like: move my essay to friday and add gym every mon 7am')
        .setRequired(true)
        .setMaxLength(2000),
    ),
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
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    // Typed to-do commands in a DM with the bot. DM channels aren't cached
    // until used, so they arrive as partials.
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Channel],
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
      // A /log line is the bot's reply, but it belongs to whoever ran it.
      const viaLog = message.author.id === client.user.id && message.interactionMetadata;
      collected.push({
        id: message.id,
        url: message.url,
        content: message.content,
        authorId: viaLog ? message.interactionMetadata.user.id : message.author.id,
        viaLog: Boolean(viaLog),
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
async function pingReminder({ kind, userId, minutes, channelId, persistent }) {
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
    content: `<@${userId}> ${REMIND_TEXT[kind].nudge(formatLength(minutes))}`,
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
  // The channel /link is run in becomes the home channel; a DM keeps the old one.
  const homeChannelId = interaction.inGuild() ? interaction.channelId : null;
  const result = await api.createLinkCode(interaction.user.id, interaction.user.tag, homeChannelId);
  if (!result.ok) {
    await interaction.editReply(`could not reach trackurtime :( (error: ${result.error || result.status})`);
    return;
  }

  const relinkNote = result.currentUsername
    ? `\n\nthis discord account is currently linked to **${result.currentUsername}**, redeeming a new code replaces it!`
    : '';

  const homeNote = homeChannelId
    ? '\n\nthis channel becomes your home channel: your public tasks get pinned here, and typed `tda`, `tdc`, `tdr` and `tdl` work here'
    : '\n\nrun `/link` in a server channel instead to make it your home channel';

  await interaction.editReply(
    `your code is **${result.code}**, good for 15 minutes\n\n` +
      `paste it into the Discord Bot section at ${config.publicUrl}/settings${relinkNote}${homeNote}`,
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

// Same lookback as /fetch, so it finds the marker /fetch would stop at.
async function findLatestMarker(channel, control, maxMessages = config.maxMessages) {
  try {
    return await scanForMarker(channel, control, maxMessages);
  } finally {
    await control?.finish();
  }
}

async function scanForMarker(channel, control, maxMessages) {
  let before;
  let scanned = 0;
  while (scanned < maxMessages) {
    const limit = Math.min(100, maxMessages - scanned);
    const page = await channel.messages.fetch({ limit, ...(before ? { before } : {}) });
    for (const message of page.values()) {
      if (message.content.split(/\r?\n/).some(isMarker)) return { message, scanned };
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
    await interaction.editReply(
      message.author.id === interaction.user.id
        ? `the newest \`---\` is one you posted, so delete it yourself: ${message.url}`
        : `the newest \`---\` was posted by <@${message.author.id}>, so i can't delete it: ${message.url}`,
    );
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

// ---------------------------------------------------------------- to-dos

// The usual reply when the app said no for a reason that isn't the command's own.
function appFailure(result) {
  return result.error === 'not_linked'
    ? 'not linked yet, run `/link` first'
    : `could not reach trackurtime :( (error: ${result.error || result.status})`;
}

const NOT_A_DATE_PREFIX = 'not-a-date:';

// `ownerId` is set on a reply everyone in the channel can see, so only the
// person who added the task can press it. A /tda reply is ephemeral anyway.
const notADateRow = (taskId, dateText, ownerId = null) =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${NOT_A_DATE_PREFIX}${taskId}${ownerId ? `:${ownerId}` : ''}`)
      .setLabel(`"${dateText}" is not a date`.slice(0, 80))
      .setStyle(ButtonStyle.Secondary),
  );

// One task, or several split on `;`, added in order, one reply for all.
async function handleTda(interaction) {
  const items = splitTasks(interaction.options.getString('task'));
  const parts = [];
  const rows = [];
  let anyAdded = false;
  for (const item of items) {
    const result = await api.addTodo(interaction.user.id, item, false);
    if (!result.ok) {
      const why = result.status === 422 ? addFailureText(result) : appFailure(result);
      parts.push(items.length > 1 ? `\`${item}\`: ${why}` : why);
      continue;
    }
    anyAdded = true;
    parts.push(addedText(result));
    // Discord allows 5 rows of buttons: one "not a date" button per task.
    if (result.dateText && rows.length < 5) rows.push(notADateRow(result.id, result.dateText));
  }
  await interaction.editReply({ content: parts.join('\n\n') || 'say what the task is', components: rows });
  if (anyAdded) requestPinSync();
}

async function handleNotADateButton(interaction) {
  const [taskId, ownerId] = interaction.customId.slice(NOT_A_DATE_PREFIX.length).split(':');
  if (ownerId && ownerId !== interaction.user.id) {
    await interaction.reply({ content: 'only the person who added that task can use this', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferUpdate();
  const result = await api.notADate(interaction.user.id, Number(taskId));
  const content = result.ok
    ? `ok, it's **${result.title}** with no date or repeat`
    : result.error === 'already'
      ? 'already done, that task has no date from its text anymore'
      : result.error === 'edited'
        ? "the task's title changed since, so i left it alone, fix the date in trackurtime"
        : result.error === 'not_found'
          ? 'that task is gone'
          : appFailure(result);
  await interaction.editReply({ content, components: [] });
  if (result.ok) requestPinSync();
}

async function handleTdc(interaction) {
  const number = interaction.options.getInteger('number');
  const result = await api.completeTodo(interaction.user.id, number);
  if (!result.ok) {
    await interaction.editReply(
      result.error === 'no_task' ? `no open task \`${number}\`, \`/tdl\` lists them` : appFailure(result),
    );
    return;
  }
  await interaction.editReply(
    result.next ? `completed **${result.title}**, the next one is due ${result.next} 🔁` : `completed **${result.title}** :>`,
  );
  requestPinSync();
}

async function handleTdr(interaction) {
  const number = interaction.options.getInteger('number');
  const result = await api.removeTodo(interaction.user.id, number);
  if (!result.ok) {
    await interaction.editReply(
      result.error === 'no_task' ? `no open task \`${number}\`, \`/tdl\` lists them` : appFailure(result),
    );
    return;
  }
  await interaction.editReply(`removed **${result.title}**`);
  requestPinSync();
}

async function handleTdl(interaction) {
  const result = await api.listTodos(interaction.user.id);
  await interaction.editReply(
    result.ok ? listText(result.tasks, config.publicUrl, { homeChannelId: result.homeChannelId }) : appFailure(result),
  );
}

// /tdpublic and /tdprivate.
const handleTdVisibility = (isPublic) => async (interaction) => {
  const number = interaction.options.getInteger('number');
  const result = await api.setTodoPublic(interaction.user.id, number, isPublic);
  if (!result.ok) {
    await interaction.editReply(
      result.error === 'no_task' ? `no open task \`${number}\`, \`/tdl\` lists them` : appFailure(result),
    );
    return;
  }
  await interaction.editReply(
    isPublic
      ? `**${result.title}** is public, it shows in your home channel's list`
      : `**${result.title}** is private, only you see it`,
  );
  requestPinSync();
};

async function handleTaskAutocomplete(interaction) {
  const result = await api.listTodos(interaction.user.id);
  const choose = interaction.commandName === 'tdu' ? doneChoices : matchChoices;
  await interaction.respond(result.ok ? choose(result.tasks, interaction.options.getFocused()) : []);
}

async function handleTdu(interaction) {
  const letter = interaction.options.getString('letter');
  const result = await api.uncompleteTodo(interaction.user.id, letter);
  if (!result.ok) {
    await interaction.editReply(uncompleteFailureText(result, letter) ?? appFailure(result));
    return;
  }
  await interaction.editReply(`**${result.title}** is back on your list${result.number ? ` as \`${result.number}\`` : ''} ↩️`);
  requestPinSync();
}

// ---------------------------------------------------------------- claude

// The deferred reply shows "thinking…" while Claude works, which can take a
// minute when it calls several tools.
async function handleClaude(interaction) {
  const result = await api.askClaude(interaction.user.id, interaction.options.getString('ask'));
  if (!result.ok) {
    await interaction.editReply(
      result.error === 'claude_off'
        ? claudeOffText(result.reason, config.publicUrl)
        : result.error === 'claude_failed'
          ? claudeFailureText(result)
          : appFailure(result),
    );
    // A failure part-way can still have changed tasks.
    if (result.error === 'claude_failed') requestPinSync();
    return;
  }
  const [first, ...more] = splitAnswer(result.answer);
  await interaction.editReply(first);
  for (const part of more) await interaction.followUp({ content: part, flags: MessageFlags.Ephemeral });
  requestPinSync();
}

const { requestPinSync } = createPinSync({ client, api, config, logError });

const typedTodos = createTypedTodos({ client, api, config, appFailure, notADateRow, requestPinSync, logError });

const dmReminders = createDmReminders({ client, api, config, logError, requestPinSync });

const handlers = {
  link: handleLink,
  profile: handleProfile,
  fetch: handleFetch,
  marker: handleMarker,
  'manual-fetch': handleManualFetch,
  'debug-fetch': handleDebugFetch,
  clear: handleClear,
  'delete-marker': handleDeleteMarker,
  log: handleLog,
  'remind-log': handleRemind('log'),
  'remind-fetch': handleRemind('fetch'),
  tda: handleTda,
  tdc: handleTdc,
  tdr: handleTdr,
  tdu: handleTdu,
  tdl: handleTdl,
  tdpublic: handleTdVisibility(true),
  tdprivate: handleTdVisibility(false),
  claude: handleClaude,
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

const TASK_NUMBER_COMMANDS = new Set(['tdc', 'tdr', 'tdpublic', 'tdprivate']);

client.on('interactionCreate', async (interaction) => {
  if (interaction.isAutocomplete()) {
    if (TASK_NUMBER_COMMANDS.has(interaction.commandName)) {
      await handleTaskAutocomplete(interaction).catch((error) =>
        logError(`/${interaction.commandName} (autocomplete)`, error, interaction.user.id),
      );
    }
    return;
  }
  if (interaction.isButton() && interaction.customId.startsWith(NOT_A_DATE_PREFIX)) {
    api.reportUsage(interaction.user.id, 'not-a-date-button');
    await handleNotADateButton(interaction).catch((error) => logError('not-a-date button', error, interaction.user.id));
    return;
  }
  if (dmReminders.isReminderButton(interaction)) {
    await dmReminders.handleButton(interaction).catch((error) => logError('reminder button', error, interaction.user.id));
    return;
  }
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

client.on('messageCreate', (message) => {
  if (message.author.bot) return;
  // A typed log line restarts that person's /remind-log timer; /log does it in handleLog.
  const reminder = reminders.get('log', message.author.id);
  if (reminder?.channelId === message.channelId && message.content.split(/\r?\n/).some(isLogLine)) {
    reminders.reset('log', message.author.id, message.channelId);
  }
  // Typed to-do commands, in the author's home channel or their DM with the bot.
  typedTodos.handleMessage(message).catch((error) => logError('typed to-do', error, message.author.id));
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

/**
 * DMs every message Claude queued with the MCP tool message_me_on_discord,
 * @mentioning the person so it notifies even in a muted DM.
 */
async function deliverQueuedMessages() {
  const result = await api.listQueuedMessages();
  if (!result.ok || result.messages.length === 0) return;

  const delivered = [];
  for (const message of result.messages) {
    try {
      const user = await client.users.fetch(message.discordUserId);
      await user.send({
        content: `<@${message.discordUserId}> ${message.text}`,
        allowedMentions: { users: [message.discordUserId] },
      });
      delivered.push(message.id);
    } catch (error) {
      // Left unacknowledged so the next poll retries it; the app drops it
      // after an hour. Usually the person shares no server with the bot or
      // has DMs from server members turned off.
      logError('message delivery', error, message.discordUserId);
    }
  }

  await api.acknowledgeMessages(delivered);
}

client.once('clientReady', async (readyClient) => {
  // Registered globally rather than per guild, so the bot works the moment
  // it's added to another server.
  const rest = new REST().setToken(config.token);
  await rest.put(Routes.applicationCommands(readyClient.user.id), { body: commands });
  console.log(`Logged in as ${readyClient.user.tag}; ${commands.length} commands registered.`);

  await loadReminders();

  requestPinSync();
  setInterval(requestPinSync, config.todoPollSeconds * 1000);

  if (config.postMarker) {
    setInterval(() => {
      postApprovedMarkers().catch((error) => logError('marker poll', error));
    }, config.markerPollSeconds * 1000);
  }

  setInterval(() => {
    deliverQueuedMessages().catch((error) => logError('message poll', error));
  }, config.messagePollSeconds * 1000);

  setInterval(() => {
    dmReminders.deliverDueReminders().catch((error) => logError('reminder poll', error));
  }, config.reminderPollSeconds * 1000);
});

// Node 20 exits on an unhandled rejection, which would take the bot offline
// over one failed reply.
process.on('unhandledRejection', (error) => logError('unhandled rejection', error));
client.on('error', (error) => logError('discord client', error));

client.login(config.token);
