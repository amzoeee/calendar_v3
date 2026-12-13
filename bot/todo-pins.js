// The two pinned to-do lists every link has: the public tasks in the home
// channel, and everything in a DM with the bot. The app says which links are
// out of date; this edits their messages, or posts and pins new ones when
// they're gone or the home channel moved, and reports back where they are.

const { PermissionFlagsBits, RESTJSONErrorCodes } = require('discord.js');
const { listText } = require('./todos');

// What posting and pinning in a server channel needs. Pin Messages was split
// off Manage Messages in 2025 and is required on its own since Feb 2026.
const PIN_PERMISSIONS = [
  ['ViewChannel', 'View Channel'],
  ['SendMessages', 'Send Messages'],
  ['PinMessages', 'Pin Messages'],
];

// Lists name people and channels, never ping them.
const NO_PINGS = { parse: [] };

function createPinSync({ client, api, config, logError }) {
  function missingPinPermissions(channel) {
    const permissions = channel.permissionsFor?.(client.user);
    return PIN_PERMISSIONS.filter(([flag]) => !permissions?.has(PermissionFlagsBits[flag])).map(([, label]) => label);
  }

  /** Edits the message, or posts and pins a new one if it's gone. Returns its id. */
  async function upsertPinned(channel, messageId, content) {
    if (messageId) {
      try {
        await channel.messages.edit(messageId, { content, allowedMentions: NO_PINGS });
        return messageId;
      } catch (error) {
        if (error.code !== RESTJSONErrorCodes.UnknownMessage) throw error;
      }
    }
    const message = await channel.send({ content, allowedMentions: NO_PINGS });
    try {
      await message.pin();
    } catch (error) {
      // Posted but unpinnable is no use as a pinned list.
      await message.delete().catch(() => {});
      throw error;
    }
    return message.id;
  }

  /** The DM list. Null when the person doesn't accept DMs from the bot. */
  async function syncDmList(link) {
    const content = listText(link.tasks, config.publicUrl, { homeChannelId: link.homeChannelId });
    try {
      const user = await client.users.fetch(link.discordUserId);
      return await upsertPinned(await user.createDM(), link.dmMessageId, content);
    } catch (error) {
      if (error.code === RESTJSONErrorCodes.CannotSendMessagesToThisUser) return null;
      throw error;
    }
  }

  /**
   * The home channel's list. Moves it when the home channel changed, and
   * says why in `channelError` when it can't be pinned there.
   */
  async function syncChannelList(link) {
    const home = link.homeChannelId;
    let current = link.channel;
    if (current && current.channelId !== home) {
      const old = await client.channels.fetch(current.channelId).catch(() => null);
      await old?.messages.delete(current.messageId).catch(() => {});
      current = null;
    }
    if (!home) return { channel: null, channelError: null };

    const channel = await client.channels.fetch(home).catch((error) => {
      if (error.code === RESTJSONErrorCodes.UnknownChannel || error.code === RESTJSONErrorCodes.MissingAccess) return null;
      throw error;
    });
    if (!channel) return { channel: null, channelError: "i can't see that channel anymore" };

    const content = listText(link.tasks, config.publicUrl, { channel: true, owner: link.discordUsername });
    // An existing list is edited even if a permission went away since:
    // editing its own message needs none of them.
    if (!current) {
      const missing = missingPinPermissions(channel);
      if (missing.length) return { channel: null, channelError: `i'm missing ${missing.join(', ')}` };
    }
    try {
      const messageId = await upsertPinned(channel, current?.messageId, content);
      return { channel: { channelId: home, messageId }, channelError: null };
    } catch (error) {
      if (error.code === RESTJSONErrorCodes.MissingPermissions || error.code === RESTJSONErrorCodes.MissingAccess) {
        return { channel: null, channelError: "i'm missing permission to pin" };
      }
      throw error;
    }
  }

  /** Said once per new problem, in the DM, so a missing permission isn't silent. */
  async function reportChannelError(link, channelError) {
    const user = await client.users.fetch(link.discordUserId);
    await user.send({
      content:
        `i can't pin your public to-do list in <#${link.homeChannelId}>, ${channelError}\n` +
        "ask a server admin to fix that, i'll try again the next time a task changes\n" +
        'your full list is still pinned here',
      allowedMentions: NO_PINGS,
    });
  }

  async function syncLink(link) {
    const dmMessageId = await syncDmList(link);
    const { channel, channelError } = await syncChannelList(link);
    if (channelError && channelError !== link.channelError) {
      await reportChannelError(link, channelError).catch((error) => logError('pinned list notice', error, link.discordUserId));
    }
    await api.acknowledgePins(link.discordUserId, link.version, link.day, { channel, channelError, dmMessageId });
  }

  async function syncStalePins() {
    const result = await api.listStalePins();
    if (!result.ok) return;
    for (const link of result.pins) {
      try {
        await syncLink(link);
      } catch (error) {
        // Left stale, so the next poll tries again.
        logError('pinned list', error, link.discordUserId);
      }
    }
  }

  /**
   * Brings every out-of-date list up to date. A change made in Discord asks
   * for this right away; the web app's changes are picked up by the poll.
   * Runs one at a time, once more if asked again meanwhile.
   */
  let running = null;
  let again = false;
  function requestPinSync() {
    if (running) {
      again = true;
      return;
    }
    running = (async () => {
      do {
        again = false;
        await syncStalePins();
      } while (again);
    })()
      .catch((error) => logError('pinned list sync', error))
      .finally(() => {
        running = null;
      });
  }

  return { requestPinSync };
}

module.exports = { createPinSync };
