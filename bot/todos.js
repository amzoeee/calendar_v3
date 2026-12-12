// Pure helpers for the to-do commands: how a task, the list, the /tda reply
// and the autocomplete choices read.

const PRIORITY_MARKS = { 3: '🔴', 2: '🟠', 1: '🔵' };

// Discord rejects a message over 2000 characters; the rest is room for the footer.
const LIST_BUDGET = 1800;

/**
 * One line of the list: "`3` 🔴 essay · Fri 5pm 🔁 · ~school". A task ticked
 * off today reads "✓ ~~essay~~" until midnight.
 */
function taskLine(task) {
  if (task.done) return `✓ ~~${task.title}~~${task.board ? ` · ~${task.board}` : ''}`;
  const mark = PRIORITY_MARKS[task.priority];
  const due = task.due ? (task.overdue ? `**${task.due}, overdue**` : task.due) : null;
  const when = [due, task.repeat ? '🔁' : null].filter(Boolean).join(' ');
  return [
    `\`${task.number}\` ${mark ? `${mark} ` : ''}${task.title}`,
    when || null,
    task.board ? `~${task.board}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The whole list, for /tdl and the pinned message. Cut short with a count
 * when it would pass Discord's limit.
 */
function listText(tasks, publicUrl) {
  if (tasks.length === 0) return '**to-do**\nnothing on your list :>';
  const lines = ['**to-do**'];
  let size = lines[0].length;
  for (let i = 0; i < tasks.length; i++) {
    const line = taskLine(tasks[i]);
    if (size + line.length + 1 > LIST_BUDGET) {
      lines.push(`...and ${tasks.length - i} more at ${publicUrl}/tasks`);
      break;
    }
    lines.push(line);
    size += line.length + 1;
  }
  return lines.join('\n');
}

/** An autocomplete choice: "3 · essay, Fri". Discord caps names at 100. */
function choiceName(task) {
  const name = `${task.number} · ${task.title}${task.due ? `, ${task.due}` : ''}`;
  return name.length > 100 ? `${name.slice(0, 99)}…` : name;
}

/** Up to 25 choices matching what's typed so far: a number, or words of the title. */
function matchChoices(tasks, typed) {
  const query = String(typed ?? '').trim().toLowerCase();
  tasks = tasks.filter((t) => !t.done);
  const matches = /^\d+$/.test(query)
    ? tasks.filter((t) => String(t.number).startsWith(query))
    : tasks.filter((t) => t.title.toLowerCase().includes(query));
  return matches.slice(0, 25).map((t) => ({ name: choiceName(t), value: t.number }));
}

/**
 * A small line under a /tda reply when Claude is on but its reading wasn't
 * used, saying why; empty otherwise.
 */
function fallbackLine(result) {
  return result.fallback ? `\n-# read with the fixed rules: ${result.fallback.reason}` : '';
}

/** The /tda reply: what it added and what it read out of the text. */
function addedText(added) {
  const read = [
    added.due && `due ${added.due}`,
    added.repeat && `repeats ${added.repeat}`,
    added.priority && `${added.priority} priority`,
    `~${added.board}`,
    ...added.tags.map((tag) => `#${tag}`),
  ].filter(Boolean);
  return `added \`${added.number}\` **${added.title}**\n${read.join(' · ')}${fallbackLine(added)}`;
}

/** Why /tda added nothing. */
function addFailureText(result) {
  return addFailureReason(result) + fallbackLine(result);
}

function addFailureReason(result) {
  const names = (list, sigil) => (list.length ? list.map((n) => `${sigil}${n}`).join(', ') : 'none yet');
  switch (result.error) {
    case 'unknown_board':
      return `you don't have a board called \`~${result.name}\`, yours are: ${names(result.boards, '~')}\nnothing was added`;
    case 'unknown_tags':
      return (
        `you don't have ${result.names.length === 1 ? 'a tag' : 'tags'} called ` +
        `${result.names.map((n) => `\`#${n}\``).join(', ')}, your task tags are: ${names(result.tags, '#')}\nnothing was added`
      );
    case 'no_title':
      return 'that was all dates and tags, say what the task is too, like `/tda essay fri`';
    default:
      return `couldn't add that :( ${result.error || result.status}`;
  }
}

/** /profile's line for the pinned list. */
function pinText(pin) {
  if (!pin) return 'off';
  return pin.private ? 'in a DM with me' : `in <#${pin.channelId}>`;
}

module.exports = { addFailureText, addedText, choiceName, listText, matchChoices, pinText, taskLine };
