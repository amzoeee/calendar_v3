// Reminder DMs: a task's reminder or timed deadline arriving, a Google
// Calendar event coming up, the 9am list of overdue tasks, and a one-off
// note when Google drops the calendar connection. The app decides what's
// due and records each as sent; this polls for them, sends them, and
// handles the Complete / Snooze 1h / Tomorrow 9am buttons on task ones.

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, RESTJSONErrorCodes } = require('discord.js');
const { taskLine } = require('./todos');

const BUTTON_PREFIX = 'dm-reminder:';
const ACTIONS = ['complete', 'snooze', 'tomorrow'];
const NO_PINGS = { parse: [] };
// Discord's limit is 2000; the digest stops short of it with a count.
const DIGEST_BUDGET = 1800;

// ------------------------------------------------------------------ text

function taskReminderText(reminder) {
  const number = reminder.number != null ? `\`${reminder.number}\` ` : '';
  const parent = reminder.parentTitle ? ` (in **${reminder.parentTitle}**)` : '';
  const head = `⏰ ${number}**${reminder.title}**${parent}`;
  if (reminder.reason === 'due') return `${head} is due now`;
  return reminder.due ? `${head}, due ${reminder.due}` : head;
}

function eventText(reminder) {
  const lines = [`📅 **${reminder.title}** ${reminder.startsIn}, ${reminder.time}`];
  if (reminder.location) lines.push(`📍 ${reminder.location}`);
  if (reminder.link && reminder.link !== reminder.location) lines.push(`🔗 ${reminder.link}`);
  return lines.join('\n');
}

function digestText(tasks, publicUrl) {
  const lines = [`**overdue** · ${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}`];
  let size = lines[0].length;
  for (let i = 0; i < tasks.length; i++) {
    const line = taskLine(tasks[i]);
    if (size + line.length + 1 > DIGEST_BUDGET) {
      lines.push(`...and ${tasks.length - i} more at ${publicUrl}/tasks`);
      break;
    }
    lines.push(line);
    size += line.length + 1;
  }
  return lines.join('\n');
}

function revokedText(publicUrl) {
  return (
    "google calendar stopped letting trackurtime in (access was removed or expired), so i've paused event reminders\n" +
    `reconnect it under Google Calendar at ${publicUrl}/settings and they start again`
  );
}

/** The DM for one reminder from the app, buttons included. */
function reminderMessage(reminder, publicUrl) {
  switch (reminder.kind) {
    case 'task':
      return { content: taskReminderText(reminder), components: [taskButtons(reminder)] };
    case 'event':
      return { content: eventText(reminder), components: [] };
    case 'digest':
      return { content: digestText(reminder.tasks, publicUrl), components: [] };
    case 'calendar_revoked':
      return { content: revokedText(publicUrl), components: [] };
    default:
      return null;
  }
}

// ------------------------------------------------------------------ buttons

// The custom id names the person reminded, so nobody else can press it, and
// the occurrence, so an old DM can't complete a repeat's next date.
const buttonId = (action, { taskId, discordUserId, occurrence }) =>
  `${BUTTON_PREFIX}${action}:${taskId}:${discordUserId}:${occurrence}`;

function parseButtonId(customId) {
  const [action, taskId, discordUserId, occurrence] = customId.slice(BUTTON_PREFIX.length).split(':');
  if (!ACTIONS.includes(action) || !/^\d+$/.test(taskId) || !discordUserId || !occurrence) return null;
  return { action, taskId: Number(taskId), discordUserId, occurrence };
}

function taskButtons(reminder) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(buttonId('complete', reminder)).setLabel('Complete').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(buttonId('snooze', reminder)).setLabel('Snooze 1h').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(buttonId('tomorrow', reminder)).setLabel('Tomorrow 9am').setStyle(ButtonStyle.Secondary),
  );
}

/** The small line added under the DM once a button did its thing. */
function outcomeLine(result) {
  if (result.action === 'complete') {
    return result.next ? `✓ completed, the next one is due ${result.next} 🔁` : '✓ completed';
  }
  return `💤 snoozed until ${result.until}`;
}

// Failures that pressing again won't fix, so the buttons go.
const FINAL_FAILURES = {
  already_done: 'already completed',
  not_found: 'that task is gone',
  moved: 'that one was already completed or moved, see trackurtime for where it is now',
  not_linked: 'not linked anymore, run `/link` first',
};

// ------------------------------------------------------------------ bot side

function createDmReminders({ client, api, config, logError, requestPinSync }) {
  /** Sends every reminder that's due, handing back the ones that failed for a passing reason. */
  async function deliverDueReminders() {
    const result = await api.listDmReminders();
    if (!result.ok || result.reminders.length === 0) return;

    const releases = [];
    for (const reminder of result.reminders) {
      const message = reminderMessage(reminder, config.publicUrl);
      if (!message) continue;
      try {
        const user = await client.users.fetch(reminder.discordUserId);
        await user.send({ ...message, allowedMentions: NO_PINGS });
      } catch (error) {
        logError(`reminder DM (${reminder.kind})`, error, reminder.discordUserId);
        // Someone who doesn't take DMs from the bot won't start to on the
        // next poll; anything else is worth another go.
        if (error.code !== RESTJSONErrorCodes.CannotSendMessagesToThisUser) {
          releases.push({ userId: reminder.userId, keys: reminder.keys });
        }
      }
    }
    if (releases.length) await api.releaseDmReminders(releases);
  }

  const isReminderButton = (interaction) => interaction.isButton() && interaction.customId.startsWith(BUTTON_PREFIX);

  async function handleButton(interaction) {
    const parsed = parseButtonId(interaction.customId);
    if (!parsed || parsed.discordUserId !== interaction.user.id) {
      await interaction.reply({ content: 'only the person this reminder is for can use these', flags: MessageFlags.Ephemeral });
      return;
    }
    api.reportUsage(interaction.user.id, `reminder-${parsed.action}-button`);
    await interaction.deferUpdate();
    const result = await api.actOnTaskReminder(interaction.user.id, parsed);
    const line = result.ok ? outcomeLine(result) : FINAL_FAILURES[result.error];
    if (!line) {
      // The app was down or broke: keep the buttons so they can try again.
      await interaction.followUp({
        content: `could not reach trackurtime :( (error: ${result.error || result.status}), try again in a bit`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const original = interaction.message?.content ?? '';
    await interaction.editReply({ content: `${original}\n-# ${line}`, components: [] });
    if (result.ok) requestPinSync();
  }

  return { deliverDueReminders, isReminderButton, handleButton };
}

module.exports = {
  createDmReminders,
  digestText,
  eventText,
  outcomeLine,
  parseButtonId,
  reminderMessage,
  taskReminderText,
};
