// Pure helpers for the to-do commands: how a task, the lists, the /tda reply
// and the autocomplete choices read, and how a typed command is recognised.

// After the title, the way Todoist and TickTick write it. High also bolds the title.
const PRIORITY_MARKS = { 3: '!!!', 2: '!!', 1: '!' };

// At the end of a public task's line, in the lists that also show private ones.
const PUBLIC_MARK = '*public*';

// Discord rejects a message over 2000 characters; the rest is room for the footer.
const LIST_BUDGET = 1800;

/**
 * One line of the list, in text formatting only:
 * "`3` **essay** !!! · Fri 5pm · every fri · ~school · *public*".
 * Overdue and ASAP are bold. A task ticked off today is small grey text,
 * "-# `a` ✓ ~~essay~~", until midnight. `markPublic` adds "· *public*".
 */
function taskLine(task, { markPublic = false } = {}) {
  const publicMark = markPublic && task.isPublic ? PUBLIC_MARK : null;
  const board = task.board ? `~${task.board}` : null;
  if (task.done) {
    const letter = task.letter ? `\`${task.letter}\` ` : '';
    // Subtext has to start the line.
    return `-# ${[`${letter}✓ ~~${task.title}~~`, board, publicMark].filter(Boolean).join(' · ')}`;
  }
  const mark = PRIORITY_MARKS[task.priority];
  const title = task.priority === 3 ? `**${task.title}**` : task.title;
  const due = !task.due ? null : task.overdue ? `**${task.due}, overdue**` : task.due === 'ASAP' ? '**ASAP**' : task.due;
  return [`\`${task.number}\` ${title}${mark ? ` ${mark}` : ''}`, due, task.repeat, board, publicMark]
    .filter(Boolean)
    .join(' · ');
}

/**
 * A list, cut short with a count when it would pass Discord's limit.
 *
 * `channel` is the one pinned in the home channel: public tasks only, headed
 * with whose list it is, since a channel can be home to several people.
 * Anything else is the full list, for the DM pin and /tdl, with public tasks
 * marked and a key saying where else they show.
 */
function listText(tasks, publicUrl, { channel = false, owner = null, homeChannelId = null } = {}) {
  if (channel) tasks = tasks.filter((t) => t.isPublic);
  const markPublic = !channel;
  let header = channel && owner ? `**${owner}'s to-do**` : '**to-do**';
  if (markPublic && tasks.some((t) => t.isPublic)) {
    header += ` · ${PUBLIC_MARK} tasks also show in ${homeChannelId ? `<#${homeChannelId}>` : 'your home channel'}`;
  }
  if (tasks.length === 0) return `${header}\n${channel ? 'nothing here yet :>' : 'nothing on your list :>'}`;
  const lines = [header];
  let size = lines[0].length;
  for (let i = 0; i < tasks.length; i++) {
    const line = taskLine(tasks[i], { markPublic });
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

/**
 * The reply to a typed tda that read a date (shown with the "not a date"
 * button) or that Claude was meant to read and didn't.
 */
function typedAddedText(added) {
  const read = [added.due && `due ${added.due}`, added.repeat && `repeats ${added.repeat}`].filter(Boolean);
  return `added \`${added.number}\` **${added.title}**${read.length ? `, ${read.join(', ')}` : ''}${fallbackLine(added)}`;
}

/** Why /tda (or a typed `tda`, with `command` set to that) added nothing. */
function addFailureText(result, command = '/tda') {
  return addFailureReason(result, command) + fallbackLine(result);
}

function addFailureReason(result, command) {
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
      return `that was all dates and tags, say what the task is too, like \`${command} essay fri\``;
    default:
      return `couldn't add that :( ${result.error || result.status}`;
  }
}

/** /profile's lines for the home channel and the two lists. */
function homeText(status) {
  const home = status.homeChannelId;
  const pins = status.todoPins;
  if (!home) return ['home channel: none, run `/link` in a server channel to set it', dmListText(pins)];
  return [
    `home channel: <#${home}>`,
    `to-do list there: ${pins?.channelError ? `not pinned, ${pins.channelError}` : 'public tasks'}`,
    dmListText(pins),
  ];
}

function dmListText(pins) {
  return `to-do list in our DM: ${pins?.dmMessageId ? 'every task' : 'not posted yet'}`;
}

const TYPED_COMMANDS = ['tda', 'tdc', 'tdr', 'tdu', 'tdl', 'tdpublic', 'tdprivate', 'cl', 'ls'];
// Other words typed for the same command.
const TYPED_ALIASES = { ls: 'tdl' };
const TYPED = new RegExp(`^(${TYPED_COMMANDS.join('|')})(?:\\s+([\\s\\S]*))?$`, 'i');

/**
 * A typed to-do command, or null when the message isn't one. The command word
 * comes first, in any case, followed by a space or nothing: `tda essay fri`,
 * `tdc 3`, `tdl`. A `tdl` with anything after it is ordinary chat. A number
 * that isn't one comes back as null, for the handler to say so.
 */
function parseTypedCommand(content) {
  const match = TYPED.exec(String(content ?? '').trim());
  if (!match) return null;
  const typedWord = match[1].toLowerCase();
  const command = TYPED_ALIASES[typedWord] ?? typedWord;
  // `cl` hands Claude the message as written, line breaks included.
  if (command === 'cl') return { command, text: (match[2] ?? '').trim() };
  const rest = (match[2] ?? '').replace(/\s+/g, ' ').trim();
  if (command === 'tdl') return rest ? null : { command };
  if (command === 'tda') return { command, text: rest };
  if (command === 'tdu') return { command, ...taskLetters(rest) };
  return { command, ...taskNumbers(rest) };
}

/**
 * Every task number in what follows `tdc` (or tdr, tdpublic, tdprivate),
 * whatever separates them: `3 5`, `3, 5`, `3 and 5`. Repeats count once.
 * `invalid` holds numbers that can't be a task's (0, or too long).
 */
function taskNumbers(rest) {
  const numbers = [];
  const invalid = [];
  for (const digits of rest.match(/\d+/g) ?? []) {
    const number = Number(digits);
    if (!Number.isSafeInteger(number) || number < 1) invalid.push(digits);
    else if (!numbers.includes(number)) numbers.push(number);
  }
  return { numbers, invalid };
}

/**
 * The letters after `tdu`, whatever separates them: `a c`, `a, c`. None means
 * the latest one ticked off. `invalid` holds words too long to be a letter.
 */
function taskLetters(rest) {
  const letters = [];
  const invalid = [];
  for (const word of rest.toLowerCase().match(/[a-z]+/g) ?? []) {
    if (word.length > 2) invalid.push(word);
    else if (!letters.includes(word)) letters.push(word);
  }
  return { letters, invalid };
}

/** Why /tdu (or typed tdu) reopened nothing. `letter` is what was asked for. */
function uncompleteFailureText(result, letter) {
  switch (result.error) {
    case 'nothing_today':
      return "you haven't completed anything today";
    case 'no_letter':
      return `nothing completed today is \`${letter}\``;
    case 'repeats':
      return `**${result.title}** repeats, so it's already back on your list for next time`;
    default:
      return null;
  }
}

/** Autocomplete for /tdu: today's ticked-off tasks, "a · essay". */
function doneChoices(tasks, typed) {
  const query = String(typed ?? '').trim().toLowerCase();
  return tasks
    .filter((t) => t.done && t.letter)
    .filter((t) => !query || t.letter.startsWith(query) || t.title.toLowerCase().includes(query))
    .slice(0, 25)
    .map((t) => {
      const name = `${t.letter} · ${t.title}`;
      return { name: name.length > 100 ? `${name.slice(0, 99)}…` : name, value: t.letter };
    });
}

/** `tda essay fri; gym mon 7am` is two tasks. Empty pieces are dropped. */
function splitTasks(text) {
  return String(text ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Typed commands work only in the author's own home channel. `status` is
 * their link, as GET /api/discord/link returns it.
 */
function isHomeChannel(status, channelId) {
  return Boolean(status?.ok && status.linked && status.homeChannelId && status.homeChannelId === channelId);
}

module.exports = {
  PUBLIC_MARK,
  addFailureText,
  addedText,
  choiceName,
  homeText,
  isHomeChannel,
  listText,
  matchChoices,
  parseTypedCommand,
  doneChoices,
  uncompleteFailureText,
  splitTasks,
  taskLine,
  typedAddedText,
};
