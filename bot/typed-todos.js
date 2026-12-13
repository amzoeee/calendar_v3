// Typed to-do commands, no slash: `tda essay fri`, `tdc 3`, `tdr 3`, `tdl`,
// `tdpublic 3`, `tdprivate 3`, and `cl <anything>` for Claude, with any
// images or PDFs attached; a reply to one of Claude's answers continues that
// conversation, `cl` or not. They work in the author's own home channel,
// where they're public, and in their DM with the bot, where they're private.
// Anywhere else they're ignored. Success is a ✅ reaction and the pinned
// lists updating; problems get a short reply that deletes itself.

const { PermissionFlagsBits } = require('discord.js');
const { checkFiles, downloadFiles } = require('./claude-files');
const { claudeAnswerParts, claudeFailureText, claudeOffText } = require('./reply');
const { addFailureText, isHomeChannel, listText, parseTypedCommand, splitTasks, typedAddedText, uncompleteFailureText } = require('./todos');

const ERROR_SECONDS = 8;
const POINTER_SECONDS = 15;
// Long enough to notice a misread date and press the button.
const DATE_REPLY_SECONDS = 60;
// Long enough to see the ✅ before the command is cleaned up.
const CLEANUP_SECONDS = 5;
// Discord allows 5 rows of buttons on a message: one "not a date" button per task.
const MAX_BUTTON_ROWS = 5;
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
   * Reactions on the command, in order (✅ unless told otherwise). With
   * Manage Messages the bot also deletes the command a few seconds later, so
   * the channel stays just the pinned list; `keep` leaves it, for a command
   * that partly failed.
   */
  async function succeed(message, emoji = ['✅'], { keep = false } = {}) {
    requestPinSync();
    try {
      // One at a time: Discord shows reactions in the order they were added.
      for (const e of emoji) await message.react(e);
    } catch {
      // No Add Reactions: say it in words instead.
      await shortReply(message, `done ${emoji.join('')}`, ERROR_SECONDS).catch(() => {});
    }
    if (!keep && message.channel.permissionsFor?.(client.user)?.has(PermissionFlagsBits.ManageMessages)) {
      later(CLEANUP_SECONDS, () => message.delete());
    }
  }

  /** `tda`: one task, or several split on `;`, added in order. */
  async function add(message, { text }, { inDm }) {
    const items = splitTasks(text);
    if (items.length === 0) return fail(message, 'say what the task is, like `tda essay fri`');
    const added = [];
    const failed = [];
    for (const item of items) {
      // Public in the home channel, private in the DM.
      const result = await api.addTodo(message.author.id, item, !inDm);
      if (result.ok) added.push(result);
      else failed.push(items.length > 1 ? `\`${item}\`: ${failureText(result)}` : failureText(result));
    }
    if (added.length === 0) return fail(message, failed.join('\n'));
    await succeed(message, ['✅'], { keep: failed.length > 0 });

    // A date read gets the "not a date" button, and a reading Claude was
    // meant to do and didn't gets a line saying why. Otherwise just the ✅.
    const dated = added.filter((r) => r.dateText).slice(0, MAX_BUTTON_ROWS);
    const lines = [...added.filter((r) => r.dateText || r.fallback).map(typedAddedText), ...failed];
    if (lines.length === 0) return;
    const seconds = dated.length ? DATE_REPLY_SECONDS : failed.length ? ERROR_SECONDS : POINTER_SECONDS;
    await shortReply(
      message,
      lines.join('\n'),
      seconds,
      dated.map((r) => notADateRow(r.id, r.dateText, message.author.id)),
    );
  }

  const failureText = (result) => (result.status === 422 ? addFailureText(result, 'tda') : appFailure(result));

  // tdc, tdr, tdpublic and tdprivate: one or more task numbers, one call each.
  // Finishing a task gets 🎉, everything else ✅. Completing or removing
  // task 6 or 7 gets 6️⃣ then 7️⃣ instead.
  const byNumber = (call, emoji, { sixSeven = false } = {}) => async (message, { command, numbers, invalid }) => {
    if (numbers.length === 0) {
      return fail(message, invalid.length ? `no open task \`${invalid[0]}\`` : `\`${command}\` needs a task number, like \`${command} 3\``);
    }
    const done = [];
    const failed = invalid.map((n) => `no open task \`${n}\``);
    for (const number of numbers) {
      const result = await call(message.author.id, number);
      if (result.ok) done.push(number);
      else failed.push(result.error === 'no_task' ? `no open task \`${number}\`` : appFailure(result));
    }
    if (done.length === 0) return fail(message, failed.join('\n'));
    const hitSixSeven = sixSeven && done.some((n) => n === 6 || n === 7);
    await succeed(message, hitSixSeven ? ['6️⃣', '7️⃣'] : [emoji], { keep: failed.length > 0 });
    if (failed.length) await shortReply(message, failed.join('\n'), ERROR_SECONDS);
  };

  /** `tdu`: reopens tasks ticked off today, by letter, or the latest one. ↩️ when it worked. */
  async function uncomplete(message, { letters, invalid }) {
    const asked = letters.length || invalid.length ? letters : [null];
    const failed = invalid.map((word) => `nothing completed today is \`${word}\``);
    let reopened = 0;
    for (const letter of asked) {
      const result = await api.uncompleteTodo(message.author.id, letter);
      if (result.ok) reopened++;
      else failed.push(uncompleteFailureText(result, letter) ?? appFailure(result));
    }
    if (reopened === 0) return fail(message, failed.join('\n'));
    await succeed(message, ['↩️'], { keep: failed.length > 0 });
    if (failed.length) await shortReply(message, failed.join('\n'), ERROR_SECONDS);
  }

  /**
   * `tdl`: a copy of the public list as it is right now, the same text as the
   * pinned one. It isn't kept up to date; the pin is.
   */
  async function showList(message, _typed, { inDm, status }) {
    const result = await api.listTodos(message.author.id);
    if (!result.ok) return fail(message, appFailure(result));
    // The DM gets everything, marked like the pinned DM list; the channel only public tasks.
    const content = inDm
      ? listText(result.tasks, config.publicUrl, { homeChannelId: status.homeChannelId })
      : listText(result.tasks, config.publicUrl, { channel: true, owner: message.author.username });
    await message.reply({ content, allowedMentions: NO_PINGS });
  }

  /**
   * `cl`: /claude, answered in the channel. The app tells Claude the reply
   * is public, so it keeps private tasks out of it and adds public ones.
   * The answer stays; the command isn't cleaned up, so the reply keeps its context.
   *
   * `replyTo` is the bot message this replies to, if any: one of Claude's
   * answers continues that conversation. `plainReply` is a reply without
   * `cl`, which the app ignores unless it continues one of theirs.
   */
  async function ask(message, { text, plainReply = false }, { inDm, replyTo }) {
    const attachments = [...message.attachments.values()];
    if (!text && attachments.length === 0) {
      return plainReply ? undefined : fail(message, "say what to ask, like `cl what's due this week?`");
    }
    const checked = checkFiles(attachments);
    if (!checked.ok) return shortReply(message, checked.why, CLAUDE_ERROR_SECONDS);

    const typing = () => message.channel.sendTyping().catch(() => {});
    typing();
    const timer = setInterval(typing, TYPING_EVERY_MS);
    let result;
    try {
      const files = await downloadFiles(checked.files);
      result = await api.askClaude(message.author.id, { text, isPublic: !inDm, files, replyTo, plainReply });
    } catch (error) {
      return shortReply(message, `${error.message} :(`, CLAUDE_ERROR_SECONDS);
    } finally {
      clearInterval(timer);
    }
    // Not a follow-up to one of their conversations.
    if (result.status === 204) return;
    if (plainReply) api.reportUsage(message.author.id, 'typed-cl-reply');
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
    const [first, ...more] = claudeAnswerParts(result);
    const sent = [await message.reply({ content: first, allowedMentions: NO_PINGS })];
    for (const part of more) sent.push(await message.channel.send({ content: part, allowedMentions: NO_PINGS }));
    requestPinSync();
    // So a reply to any part of the answer continues the conversation.
    if (result.conversationId) {
      const noted = await api.noteClaudeMessages(message.author.id, result.conversationId, sent.map((m) => m.id));
      if (!noted.ok) logError('noting a Claude answer', new Error(noted.error || `status ${noted.status}`), message.author.id);
    }
  }

  const run = {
    tda: add,
    tdc: byNumber(api.completeTodo, '🎉', { sixSeven: true }),
    tdr: byNumber(api.removeTodo, '✅', { sixSeven: true }),
    tdpublic: byNumber((id, number) => api.setTodoPublic(id, number, true), '✅'),
    tdprivate: byNumber((id, number) => api.setTodoPublic(id, number, false), '✅'),
    tdu: uncomplete,
    tdl: showList,
    cl: ask,
  };

  /** The id of the bot's message that `message` replies to, if it replies to one. */
  const repliedToBot = (message) =>
    message.reference?.messageId && message.mentions?.repliedUser?.id === client.user.id ? message.reference.messageId : null;

  /** From the messageCreate listener, for every message a person posts. */
  async function handleMessage(message) {
    // Cheap enough for every message: one regex, and a call only on a match.
    const replyTo = repliedToBot(message);
    // A reply to the bot with no command in front may be a follow-up to Claude.
    const typed = parseTypedCommand(message.content) ?? (replyTo ? { command: 'cl', text: message.content.trim(), plainReply: true } : null);
    if (!typed) return;
    const inDm = !message.inGuild();
    const status = await api.getLinkStatus(message.author.id);
    if (inDm ? !(status?.ok && status.linked) : !isHomeChannel(status, message.channelId)) return;

    if (!typed.plainReply) api.reportUsage(message.author.id, `typed-${typed.command}`);
    try {
      await run[typed.command](message, typed, { inDm, status, replyTo });
    } catch (error) {
      logError(`typed ${typed.command}`, error, message.author.id);
      await fail(message, 'something broke :( check the bot logs').catch(() => {});
    }
  }

  return { handleMessage };
}

module.exports = { createTypedTodos };
