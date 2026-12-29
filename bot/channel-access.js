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
const ACCESS_SEE_ID = `${CHANNEL_ACCESS_PREFIX}see`;
const ACCESS_HIDE_ID = `${CHANNEL_ACCESS_PREFIX}hide`;
const ACCESS_PRIVATE_ID = `${CHANNEL_ACCESS_PREFIX}private`;
const ACCESS_PUBLIC_ID = `${CHANNEL_ACCESS_PREFIX}public`;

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
  if (allowed.length > 0) lines.push(`shared with: ${allowed.join(', ')}`);
  if (denied.length > 0) lines.push(`blocked: ${denied.join(', ')}`);
  lines.push('', "-# server admins can always see every channel — that's discord's rule, not mine");
  return lines.join('\n');
}

/**
 * What an edited picker means: the selection replaces the list, so what's
 * new gets added and what's gone gets removed. Both lists ignore the caller
 * and the bot — hiding the channel from yourself locks you out of the very
 * channel you manage, hiding it from the bot breaks /fetch, and neither
 * needs an allow entry to see it.
 */
function diffSelection(currentIds, selectedIds, { callerId, botId }) {
  const protectedIds = new Set([callerId, botId]);
  const current = new Set(currentIds.filter((id) => !protectedIds.has(id)));
  const target = new Set(selectedIds.filter((id) => !protectedIds.has(id)));
  return {
    add: [...target].filter((id) => !current.has(id)),
    remove: [...current].filter((id) => !target.has(id)),
    skipped: selectedIds.filter((id) => protectedIds.has(id)),
  };
}

/** One or two lines saying what an edit to the shared-with list did. */
function seeLine(addMentions, removeMentions) {
  const parts = [];
  if (addMentions.length > 0) {
    parts.push(`✅ shared with ${addMentions.join(', ')} — they can see it even while it's hidden from @everyone`);
  }
  if (removeMentions.length > 0) {
    parts.push(`removed ${removeMentions.join(', ')} from the shared list`);
  }
  if (parts.length === 0) return "\n\nno change — that's the same list as before";
  return `\n\n${parts.join('\n')}`;
}

/** The same for the blocked list. */
function hideLine(addMentions, removeMentions, skippedCount = 0) {
  const parts = [];
  if (addMentions.length > 0) parts.push(`🚫 blocked ${addMentions.join(', ')} — they can't see this channel anymore`);
  if (removeMentions.length > 0) parts.push(`unblocked ${removeMentions.join(', ')}`);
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
  const who = adminNames.join(', ');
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
  accessSummary,
  adminNote,
  diffSelection,
  hideLine,
  seeLine,
};
