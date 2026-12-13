// Typed to-do commands, no slash: `tda essay fri`, `tdc 3`, `tdr 3`, `tdl`,
// `tdpublic 3`, `tdprivate 3`, and `cl <anything>` for Claude. They work only
// in the author's own home channel and are ignored anywhere else. Success is a ✅ reaction and the
// pinned lists updating; problems get a short reply that deletes itself.

const { PermissionFlagsBits } = require('discord.js');
const { claudeFailureText, claudeOffText, splitAnswer } = require('./reply');
const { addFailureText, isHomeChannel, parseTypedCommand, typedAddedText } = require('./todos');

const ERROR_SECONDS = 8;
const POINTER_SECONDS = 15;
// Long enough to notice a misread date and press the button.
const DATE_REPLY_SECONDS = 60;
// Long enough to see the ✅ before the command is cleaned up.
const CLEANUP_SECONDS = 5;
// Claude's setup steps or failure reason take longer to read than an error.
const CLAUDE_ERROR_SECONDS = 30;
// Discord shows "typing…" for 10 seconds per call.
const TYPING_EVERY_MS = 8000;
const NO_PINGS = { parse: [], repliedUser: false };

function createTypedTodos({ client, api, config, appFailure, notADateRow, requestPinSync, logError }) {
  const later = (seconds, fn) => setTimeout(() => fn().catch(() => {}), seconds * 1000);

  /** A reply to the command that deletes itself after `seconds`. */
  async function shortReply(message, content, seconds, components = []) {
    const reply = await message.reply({ content, components, allowedMentions: NO_PINGS });
    later(seconds, () => reply.delete());
  }

  const fail = (message, content) => shortReply(message, content, ERROR_SECONDS);

  /**
   * ✅ on the command. With Manage Messages the bot also deletes the
   * command a few seconds later, so the channel stays just the pinned list.
   */
  async function succeed(message) {
    requestPinSync();
    try {
      await message.react('✅');
    } catch {
      // No Add Reactions: say it in words instead.
      await shortReply(message, 'done ✅', ERROR_SECONDS).catch(() => {});
    }
    if (message.channel.permissionsFor?.(client.user)?.has(PermissionFlagsBits.ManageMessages)) {
      later(CLEANUP_SECONDS, () => message.delete());
    }
  }

  async function add(message, { text }) {
    if (!text) return fail(message, 'say what the task is, like `tda essay fri`');
    const result = await api.addTodo(message.author.id, text, true);
    if (!result.ok) return fail(message, result.status === 422 ? addFailureText(result, 'tda') : appFailure(result));
    await succeed(message);
    // A date read gets the "not a date" button, and a reading Claude was
    // meant to do and didn't gets a line saying why. Otherwise just the ✅.
    if (result.dateText) {
      await shortReply(message, typedAddedText(result), DATE_REPLY_SECONDS, [
        notADateRow(result.id, result.dateText, message.author.id),
      ]);
    } else if (result.fallback) {
      await shortReply(message, typedAddedText(result), POINTER_SECONDS);
    }
  }

  // tdc, tdr, tdpublic and tdprivate: a task number, then one call.
  const byNumber = (call) => async (message, { command, number }) => {
    if (number == null) return fail(message, `\`${command}\` needs a task number, like \`${command} 3\``);
    const result = await call(message.author.id, number);
    if (!result.ok) {
      return fail(message, result.error === 'no_task' ? `no open task \`${number}\`` : appFailure(result));
    }
    await succeed(message);
  };

  async function pointToList(message, _typed, status) {
    const pin = status.todoPins?.channel;
    if (pin?.channelId === message.channelId) {
      const url = `https://discord.com/channels/${message.guildId}/${pin.channelId}/${pin.messageId}`;
      return shortReply(message, `your public list is pinned here: ${url}\n\`/tdl\` shows everything, only to you`, POINTER_SECONDS);
    }
    if (status.todoPins?.channelError) {
      return shortReply(message, `i couldn't pin your list here, ${status.todoPins.channelError}\nit's in our DM`, POINTER_SECONDS);
    }
    requestPinSync();
    return shortReply(message, "your list isn't up yet, it'll be pinned here in a few seconds", POINTER_SECONDS);
  }

  /**
   * `cl`: /claude, answered in the channel. The app tells Claude the reply
   * is public, so it keeps private tasks out of it and adds public ones.
   * The answer stays; the command isn't cleaned up, so the reply keeps its context.
   */
  async function ask(message, { text }) {
    if (!text) return fail(message, "say what to ask, like `cl what's due this week?`");
    const typing = () => message.channel.sendTyping().catch(() => {});
    typing();
    const timer = setInterval(typing, TYPING_EVERY_MS);
    let result;
    try {
      result = await api.askClaude(message.author.id, text, true);
    } finally {
      clearInterval(timer);
    }
    if (!result.ok) {
      // A failure part-way can still have changed tasks.
      if (result.error === 'claude_failed') requestPinSync();
      const content =
        result.error === 'claude_off'
          ? claudeOffText(result.reason, config.publicUrl)
          : result.error === 'claude_failed'
            ? claudeFailureText(result)
            : appFailure(result);
      return shortReply(message, content, CLAUDE_ERROR_SECONDS);
    }
    const [first, ...more] = splitAnswer(result.answer);
    await message.reply({ content: first, allowedMentions: NO_PINGS });
    for (const part of more) await message.channel.send({ content: part, allowedMentions: NO_PINGS });
    requestPinSync();
  }

  const run = {
    tda: add,
    tdc: byNumber(api.completeTodo),
    tdr: byNumber(api.removeTodo),
    tdpublic: byNumber((id, number) => api.setTodoPublic(id, number, true)),
    tdprivate: byNumber((id, number) => api.setTodoPublic(id, number, false)),
    tdl: pointToList,
    cl: ask,
  };

  /** From the messageCreate listener, for every message a person posts. */
  async function handleMessage(message) {
    // Cheap enough for every message: one regex, and a call only on a match.
    const typed = parseTypedCommand(message.content);
    if (!typed || !message.inGuild()) return;
    const status = await api.getLinkStatus(message.author.id);
    if (!isHomeChannel(status, message.channelId)) return;

    api.reportUsage(message.author.id, `typed-${typed.command}`);
    try {
      await run[typed.command](message, typed, status);
    } catch (error) {
      logError(`typed ${typed.command}`, error, message.author.id);
      await fail(message, 'something broke :( check the bot logs').catch(() => {});
    }
  }

  return { handleMessage };
}

module.exports = { createTypedTodos };
