// Pure helpers for /channel-access, which edits who can see a log channel.
// Everything that talks to Discord stays in index.js; what's here is the
// decision-making and wording, so it can be tested.
//
// The model: two lists, shown as pre-filled people-pickers. "can always see
// it" (a personal allow) and "never sees it" (a
// personal deny — which overrides an allow, so hiding wins). Editing a
// picker REPLACES its list: deselecting someone is how they're forgotten.
// Both take people and roles. One button hides the channel from @everyone.

const CHANNEL_ACCESS_PREFIX = 'channel-access:';
// Discord's cap on a select menu.
const PICKER_MAX = 25;
const ACCESS_SEE_ID = `${CHANNEL_ACCESS_PREFIX}see`;
const ACCESS_HIDE_ID = `${CHANNEL_ACCESS_PREFIX}hide`;
const ACCESS_PRIVATE_ID = `${CHANNEL_ACCESS_PREFIX}private`;
const ACCESS_PUBLIC_ID = `${CHANNEL_ACCESS_PREFIX}public`;

/** A comma-separated list that stops at `max`, so a reply stays under Discord's 2000 characters. */
function shorten(names, max = 5) {
  const rest = names.length - max;
  return names.slice(0, max).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
}

/** Said when a list is longer than its picker. */
function overflowNote(sharedCount, blockedCount) {
  if (Math.max(sharedCount, blockedCount) <= PICKER_MAX) return '';
  return `\n-# a picker only fits ${PICKER_MAX}, anyone past that stays on the list until there's room to show them`;
}

/**
 * The header of the /channel-access reply: who sees the channel right now.
 * `allowed` and `denied` are display strings (mentions), already split out
 * from the channel's permission overwrites.
 */
function accessSummary({ everyoneHidden, everyoneSees = !everyoneHidden, allowed, denied }) {
  const lines = [];
  lines.push(
    everyoneHidden
      ? "🔒 **hidden from @everyone** — only you, me, admins and whoever it's shared with can see it"
      : everyoneSees
        ? '🌐 **@everyone can see this channel**'
        : '🌐 **not hidden from @everyone** — anyone whose server role lets them see channels can see it',
  );
  if (allowed.length > 0) lines.push(`shared with: ${shorten(allowed, 10)}`);
  if (denied.length > 0) lines.push(`blocked: ${shorten(denied, 10)}`);
  lines.push('', "-# server admins can always see every channel — that's discord's rule, not mine");
  return lines.join('\n');
}

/**
 * What an edited picker means: the selection replaces what the picker showed
 * (`shownIds`), so anything it had no room for stays on the list. Both lists ignore the caller
 * and the bot — hiding the channel from yourself locks you out of the very
 * channel you manage, hiding it from the bot breaks /fetch, and neither
 * needs an allow entry to see it.
 */
function diffSelection(currentIds, selectedIds, { callerId, botId, shownIds = currentIds }) {
  const protectedIds = new Set([callerId, botId]);
  const current = new Set(currentIds.filter((id) => !protectedIds.has(id)));
  const shown = new Set(shownIds);
  const target = new Set(selectedIds.filter((id) => !protectedIds.has(id)));
  return {
    add: [...target].filter((id) => !current.has(id)),
    remove: [...current].filter((id) => shown.has(id) && !target.has(id)),
    skipped: selectedIds.filter((id) => protectedIds.has(id)),
  };
}

/** One or two lines saying what an edit to the shared-with list did. */
function seeLine(addMentions, removeMentions) {
  const parts = [];
  if (addMentions.length > 0) {
    parts.push(`✅ shared with ${shorten(addMentions)} — they can see it even while it's hidden from @everyone`);
  }
  if (removeMentions.length > 0) {
    parts.push(`removed ${shorten(removeMentions)} from the shared list`);
  }
  if (parts.length === 0) return "\n\nno change — that's the same list as before";
  return `\n\n${parts.join('\n')}`;
}

/** For entries Discord refused to change, usually over a permission the bot lacks. */
function failedLine(mentions) {
  if (mentions.length === 0) return '';
  return (
    `\n⚠️ couldn't change ${shorten(mentions)}, there may be a permission in that entry i don't have, ` +
    'try giving my role **Manage Permissions** on this channel itself'
  );
}

/** For people taken off the shared list who a role still lets in. */
function stillSeesLine(mentions) {
  if (mentions.length === 0) return '';
  return `\n⚠️ ${shorten(mentions)} can still see it through a role, block them to keep them out`;
}

/** The same for the blocked list. */
function hideLine(addMentions, removeMentions, skippedCount = 0) {
  const parts = [];
  if (addMentions.length > 0) parts.push(`🚫 blocked ${shorten(addMentions)} — they can't see this channel anymore`);
  if (removeMentions.length > 0) parts.push(`unblocked ${shorten(removeMentions)}`);
  if (skippedCount > 0) {
    parts.push("(you and i can't be blocked — you'd lock yourself out, and /fetch has to read this channel)");
  }
  if (parts.length === 0) return "\n\nno change — that's the same list as before";
  return `\n\n${parts.join('\n')}`;
}

/**
 * Discord lets anyone with Administrator see every channel, overwrites or
 * not, and muting is a personal client setting no bot can set for someone
 * else. Said out loud rather than silently applying a deny that does nothing.
 */
function adminNote(adminNames) {
  if (adminNames.length === 0) return '';
  const who = shorten(adminNames);
  const verb = adminNames.length === 1 ? 'is a server admin' : 'are server admins';
  return (
    `\n${who} ${verb} — discord shows admins every channel no matter what. ` +
    'i also can\'t mute it for them (muting is personal), but they can right-click the channel → notification settings → mute it themselves.'
  );
}

module.exports = {
  ACCESS_HIDE_ID,
  ACCESS_PRIVATE_ID,
  ACCESS_PUBLIC_ID,
  ACCESS_SEE_ID,
  CHANNEL_ACCESS_PREFIX,
  PICKER_MAX,
  accessSummary,
  adminNote,
  diffSelection,
  failedLine,
  hideLine,
  overflowNote,
  seeLine,
  shorten,
  stillSeesLine,
};
