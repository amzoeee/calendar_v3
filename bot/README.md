# trackurtime Discord bot

A "go fetch" bot: it reads your shorthand log lines out of a Discord channel
and stages them in trackurtime as pending events, which you then approve in
the web UI. Nothing it does writes to your events directly. It also adds,
completes and lists trackurtime tasks, see [To-dos](#to-dos).

## Commands

| Command | What it does |
| --- | --- |
| `/link` | Gives you a one-time code to connect this Discord account to a trackurtime account. The channel you run it in becomes your [home channel](#the-home-channel). |
| `/profile` | Shows your linked trackurtime account, Discord username, timezone, `/remind-log` and `/remind-fetch` settings, whether a `---` is posted after approving, your home channel and your two pinned to-do lists. |
| `/fetch [date] [merge] [military] [lookback]` | Reads back through the channel until it hits a `---` marker, takes your lines that start with a valid time, and stages them. |
| `/marker on:true\|false` | Choose whether a `---` gets posted in the channel after you approve a staged log. |
| `/delete-marker [lookback]` | Deletes the newest `---` in the channel, for when one went up by mistake, so the next `/fetch` reads past it again. |
| `/log name` | Posts `<current time> name` in the channel as a log line, e.g. `2:30pm study`. |
| `/manual-fetch [date] [merge] [lookback]` | Same scan as `/fetch`, but prints the lines back to you instead of staging anything. For copy-pasting somewhere else. |
| `/debug-fetch [date] [merge] [military] [user] [lookback]` | Server admins only. Same scan as `/fetch`, but takes lines from `user` (or from everyone if left empty) and lists the events they would make, with their calculated times, links to the messages they came from, and a link to the `---` the scan stopped at. Stages nothing; times are read in **your** link's timezone. |
| `/clear` | Throws away every event you have staged but not approved yet, same as discarding in the web UI. The reply to a `/fetch` also has a button that does this. |
| `/remind-log length [persistent]` | Pings you in this channel whenever you go `length` without a log line here. `length:off` turns it off. |
| `/remind-fetch length [persistent]` | Pings you in this channel whenever you go `length` without running `/fetch`. `length:off` turns it off. |
| `/tda task` | Adds a private task, e.g. `/tda essay fri 5pm !h #reading ~school`. |
| `/tdc number` | Completes task `number`. Autocompletes your open tasks. |
| `/tdr number` | Removes task `number` without completing it. Autocompletes too. |
| `/tdl` | Lists all your open tasks, public and private. |
| `/tdpublic number` | Makes task `number` public, so it shows in your home channel's list. Autocompletes too. |
| `/tdprivate number` | Makes task `number` private again. Autocompletes too. |
| `/claude ask [file]…` | Asks Claude to answer a question or make changes, e.g. `/claude move my essay to friday and add gym every mon 7am`, with up to four images or PDFs. See [Claude](#claude). |

All replies are ephemeral — only you see them — except `/log`'s line.
In your home channel you can also type the to-do commands without the slash,
see [Typed commands](#typed-commands).

## To-dos

`/tda` reads the task the way Todoist does and takes the extras out of the
title. The reply says what it read.

| Write | Gets you |
| --- | --- |
| `tod`, `tom`, `fri`, `next fri`, `fri 5pm`, `next week`, `this weekend` | A deadline. `next fri` is Friday of next week; `next week` is next Monday; `this weekend` is the coming Saturday. |
| `in 3 days`, `in 2 weeks`, `end of month`, `mid jan`, `jan 27`, `12/20` | A deadline. A date without a year is the next one to come round. |
| `5pm`, `17:30`, `in the evening`, `tonight` | A time. Morning is 9am, afternoon noon, evening 7pm, night 10pm. A bare `at 5` means 5pm. |
| `asap` | ASAP instead of a date. |
| `every mon`, `every other tue starting mar 3`, `every 2 weeks`, `daily`, `every weekday`, `every 3rd friday`, `every jan 27` | A repeat. Completing the task moves it to the next date. |
| `!h` `!m` `!l` | High, medium or low priority. |
| `#reading` | A task tag, matched ignoring case. Several are fine. |
| `~school` | The list (board) it goes in. Without one, your default list. |
| `@` before a date | Read it as a date even where it wouldn't be, e.g. `read @tom`. |
| `"quotes"` | Keep the words inside in the title, e.g. `"monday" notes`. |

Only one date or repeat is read per task. Words that only look like dates are
left alone: `call Tom`, `SAT prep`, `monthly report`, `read 1/2 the book`. If
it still guesses wrong, the reply has a button that puts the words back in the
title and drops the date and repeat. An unknown `#tag` or `~list` adds nothing
and lists the ones you have; make new ones in the web app.

Times are read in your link's timezone (see [Timezones](#timezones)).

### Numbers

Every open top-level task has a number, shown in `/tdl` and used by `/tdc`,
`/tdr`, `/tdpublic` and `/tdprivate`. A task keeps its number until it's completed or removed, and a new
task takes the smallest free one, so numbers stay short. Tasks added in the web
app get numbers too. A repeating task keeps its number when completed, since
it moves to its next date rather than closing. `/tdc` also completes the task's
subtasks, like ticking it in the web app.

`/tdl` sorts high priority first, then by deadline, with undated tasks last.

### The home channel

The channel you run `/link` in becomes your home channel. Running `/link`
again somewhere else moves it there and keeps every other setting; running it
in a DM keeps the one you had. `/profile` shows it. Several people can share
one home channel. `/fetch` and the reminders don't use it.

### Public and private tasks

Every task is public or private. Public tasks show in the list pinned in your
home channel, where others can see them. Private ones only show in your DM
list, `/tdl` and the web app.

- A typed `tda` in your home channel adds a **public** task.
- `/tda` adds a **private** task, wherever you run it.
- A task added in the web app follows Settings → Discord Bot → "New tasks from
  the web app are", which starts at private. The composer's details panel can
  change it for one task.
- Anything else that makes tasks (`/claude`, Claude reading `/tda`, the MCP
  server) makes them private unless it says otherwise. Claude's task tools
  take a `public` setting, so "add this to my public list" works.
- With Claude on, a typed `tda` is still public: Claude reads the line, the
  typed command decides who sees it.

Switch a task with `/tdpublic 3` or `/tdprivate 3`, typed `tdpublic 3` or
`tdprivate 3` in your home channel, or the Private / Public toggle in the web
app's edit dialog. Subtasks aren't on the Discord lists, so they have no toggle.

### Typed commands

In your home channel and in your DM with the bot, the same commands work typed
as a normal message. In the channel they're public: `tda` adds a public task,
`tdl` shows your public list and `cl` answers in public. In the DM they're
private: `tda` adds a private task, `tdl` shows everything with *public* on public
tasks and `cl` answers like `/claude`. The commands:
`tda essay fri !h`, `tdc 3`, `tdr 3`, `tdl`, `tdpublic 3`, `tdprivate 3`, and
`cl <anything>` for Claude. The
command word can be in any case and has to come first. Anywhere else, or typed
by someone whose home channel this isn't, they're ignored. The bot only looks
at messages that start with one of those words, so nothing else costs a call.

- On success the bot reacts ✅ (🎉 for `tdc`) and both lists update. There's no reply.
  Completing or removing task 6 or 7 gets 6️⃣ 7️⃣ instead.
- `tda` (typed or `/tda`) takes several tasks split by `;`: `tda essay fri; gym mon 7am`.
  `tdc`, `tdr`, `tdpublic` and `tdprivate` take several numbers, split by anything:
  `tdc 3 5`, `tdr 3, 4`. The ones that worked are done; any that didn't get a short
  reply, and then the command isn't deleted.
- A `tda` that read a date also gets a short reply saying what it read, with
  the "not a date" button. Only you can press it, and the reply deletes itself
  after a minute.
- With Claude on, a `tda` Claude couldn't read gets the same short reply with
  the fixed-rules line (see [Claude](#claude)), gone after a few seconds when
  there's no button.
- Problems (unknown `#tag` or `~list`, no such task number, no title) get a
  short reply that deletes itself after a few seconds.
- `tdl` (or `ls`) replies with a copy of your public list as it is right now, the same
  text as the pinned one. The copy isn't updated afterwards; the pin is. Use
  `/tdl` for everything, private tasks included.
- `tdc`, `tdr`, `tdpublic` and `tdprivate` take any of your task numbers,
  private ones included. The channel only sees the number and the ✅.
- `cl` is `/claude` answered in the channel: the bot shows "typing…" while
  Claude works, and the answer stays. Claude is told the reply is public, so
  tasks it adds are public unless you ask for private, and it refers to private
  tasks by number only. `cl` messages aren't deleted, so the answer keeps its
  question. With Claude off or failing, the reply says why and deletes itself
  after 30 seconds. Attach images or PDFs to a `cl` and Claude reads them too;
  a `cl` with only files and no words works.
- Replying to one of Claude's answers, with or without `cl`, carries on that
  conversation (see [Claude](#claude)). Anyone else's reply to it is ignored.

If the bot has **Manage Messages** in the channel, it deletes your command a
few seconds after the ✅, so the channel stays just the list. Without it your
messages stay. Failed commands are never deleted, so you can see what to fix.

### The pinned lists

Once you're linked, the bot keeps two lists pinned, with nothing to turn on:

- **In your home channel:** your public tasks, headed with your username.
- **In your DM with the bot:** every task. Public ones end in *public*. Priority shows as !!!, !! or ! after the title, repeats in words, and tasks finished today in small grey text at the bottom, in the order you finished them.

The bot edits both whenever a task changes: at once for changes made from
Discord, and within `TODO_POLL_SECONDS` for changes made in the web app. It
also redraws them at your midnight, so "Today" and "Tomorrow" stay right and
yesterday's struck-through tasks drop off. If someone deletes one, the bot
posts and pins a new one on the next change. When your home channel moves,
the old channel list is deleted and a new one is pinned in the new channel.

In your home channel the bot needs **View Channel**, **Send Messages** and
**Pin Messages**. Discord split Pin Messages off Manage Messages in August 2025
and has required it since February 23, 2026. If one is missing, the bot DMs
you once saying which, `/profile` shows it, and the DM list carries on as
normal. It tries again on the next task change, or when you rerun `/link`.

## `/log`

The time is the current time in your link's timezone, written with am/pm
(`2:30pm`) so it reads the same whatever `military` is set to. It's plain text rather than a Discord
timestamp, so it copies cleanly and `/fetch` can read it. The line is the bot's
message, but `/fetch` counts it as yours.

A line's time marks when that activity ended. So if your last `/log` since the
last `---` has the same name (ignoring case), the bot deletes it and the new
line covers both — one event instead of two. Only its own `/log` messages get
deleted, never lines you typed yourself.

A time is read as the next time that clock reading comes round, so two lines
in a row with the same time put the second a full day later. `/log` still
posts the line but privately warns you when your previous line has the same
time and a different name. The warning has buttons to delete the new line, or
the earlier one if `/log` posted that too — only the bot can delete its own
messages. A line you typed yourself you delete as usual.

## Reminders

`/remind-log` and `/remind-fetch` each start a timer, e.g. `length:2h` (also
`90m`, `1hr30m`, `1.5h`, `30d`, `2w`; at least 1 minute, no upper limit). When it runs out
the bot pings you in the channel you set it in, then again every `length` until
the timer is reset. With `persistent:false` it pings once and then waits for
the reset. Either way the reset starts the countdown again. What resets it:

- `/remind-log`: a log line you type in that channel, or a `/log` there.
- `/remind-fetch`: a `/fetch` that stages something or finds nothing new, from
  any channel.

Running the command again replaces the length and `persistent` (which defaults
to true) and moves the reminder to the current channel. Settings are kept in trackurtime, so they survive a bot
restart, though the countdown starts over from when the bot came back up.
Unlinking stops them.

## How `/fetch` decides what to take

It pages back through channel history 100 messages at a time, expanding the
search until it finds a `---` marker or reaches `FETCH_MAX_MESSAGES` (or the
command's `lookback` option, up to 50000) — and it says so when it stops at
that limit, since there may be more log above. From
everything newer than that marker it keeps only **your own** messages' lines
that start with a valid shorthand time (`9`, `930`, `0930`, `1430`, optionally
followed by `am`/`pm`), in chronological order. Any line opening with three or more dashes
counts as a marker, whoever posted it — including the bot — so a shared log
channel works fine.

A line whose name is just `.`, like `415 .`, repeats the name of your previous
line, looking above the marker if it's the first one. With `merge` on (the
default), `410 research` then `415 .` becomes one research event ending at 415.

Once you **approve** the staged batch in the calendar, the bot posts a `---` of
its own in the channel it took the lines from, so the next `/fetch` picks up
exactly where this one stopped. `/marker on:false` turns that off for your
account alone — everyone else sharing the bot keeps their own setting, and
`/profile` shows yours. With it off you need to post markers yourself, or
`/fetch` will keep re-reading the same lines. Discarding the batch (in the web UI or with `/clear`) posts nothing: a marker
drawn under a log you threw away would hide those lines from the next `/fetch`
for good. Approval happens in a browser, so the bot asks the app every
`MARKER_POLL_SECONDS` whether anything it staged has been approved since. Set
`FETCH_POST_MARKER=false` if you would rather post markers yourself.

### Restarting from a time: `---10am`

Normally the first line after a marker covers everything since the previous
event, so after a day you didn't log, that line would stretch over the whole
gap. If nothing is on the calendar yet that day, it starts when the `---` was
posted instead of at midnight. A marker with a time, like `---10am` or `--- 1030`, says where tracking
starts again instead. Post it, then log as usual: `11am sleep` becomes sleep
from 10 to 11, and nothing is staged for the time before 10am.

The time means the latest 10am at or before the marker was posted, so
`---1130pm` posted just after midnight means last night. With
`/fetch date:...` it's that time on the given day. It's best to `/fetch` your
old lines first, then post the timed marker: anything above it is skipped.

If a `---` went up too early, `/delete-marker` removes the newest one in the
channel, whoever it was posted for. Only markers the bot posted can be deleted
this way; it links you to one someone typed so they can delete it themselves.

`/fetch` won't stage anything while an earlier batch is still waiting;
approve it, or `/clear` it and fetch again.

Dates come from the log itself if it has one, otherwise from the day the `---`
it stopped at was posted, since that marks the end of the previous event. With
no marker it falls back to the day you posted the oldest line it took.
`/fetch date:2026-09-19` overrides all of these.

By default back-to-back lines with the same name collapse into one event
(`merge:false` keeps them separate).
A line's time is when that activity ended, so the last of the run is kept:
`1400 study` then `1500 study` becomes one study event ending at 1500. Names
match ignoring case.

`military:false` stops reading a leading 0 as 24h. By default `0145` is
always 1:45am; with it off, `0145` is treated like `145` and lands on whichever
of 1:45am or 1:45pm comes next. Times like `1430` or `0030` are still 24h.

`/manual-fetch` heads its output with that date and a `---` (or the timed marker it stopped at), which is the shape
the calendar's own paste form reads, so the block you copy carries its day with
it. `/manual-fetch date:2026-09-19` sets that header.

## Claude

`/claude` hands your message to Claude, running on your own Claude plan, with
trackurtime's tools: it can list, add, change, complete and remove tasks, add
and change tracked time, read and add Google Calendar events if you've
connected it, and answer questions about any of that. The reply shows
"thinking…" while it works, which can take a minute when it uses several tools,
and then Claude's answer. An answer over Discord's 2000 characters arrives in
several messages.

Attach images or PDFs (a timetable, a syllabus, a screenshot) and Claude reads
them with your message and decides what to do: answer, add tasks, add calendar
events. It takes PNG, JPEG, GIF and WebP images and PDFs, up to 4 files, images
up to 5 MB and PDFs up to 10 MB, 15 MB together; anything else gets a reply
saying so. Before adding, changing or removing several things at once, such as
a term's worth of classes from a timetable, Claude lists what it will do and
waits for you to say yes or correct it. A single clear change just happens.

Claude remembers the conversation for 30 minutes after its last answer, what
it read and did included:

- Reply to a `cl` answer (any part of it) to carry on. In the channel the
  reply is public, in the DM private, the same as `cl` there.
- `/claude`'s answer is only shown to you, so Discord can't reply to it. It
  has a **Reply** button instead, which opens a box for your next message and
  any files, and the answer comes back only to you again.
- A new `cl` or `/claude` starts a new conversation. So does a reply after 30
  minutes, with a small first line saying so. A private conversation (the DM,
  or `/claude`) never carries on in public.

With Claude on, `/tda` and a typed `tda` also have Claude read the line, so phrasing the fixed
rules don't know can still get a date. Claude fills in the same things the rules do and only uses boards and tags you
have. If it can't (the plan's usage limit is reached, the token stopped
working, it took too long, or its answer didn't check out), the task is added
with the fixed rules and the reply ends with a small line saying why, e.g.
`read with the fixed rules: your Claude plan's usage limit is reached, resets
3:45pm`. The "not a date" button works the same either way. Tasks Claude adds,
from `/claude` or `/tda`, are private unless you ask for your public list; a
typed `tda` stays public. `/claude`'s reply is only shown to you.

Without a token or a sign-in, `/claude` replies with how to set one up: Sign
in with Claude in Settings → Claude in Discord, or run `claude setup-token` on
your computer and paste the token there. The main README's [Claude in Discord](../README.md#claude-in-discord)
section has the details.

## Reminder DMs

Once you're linked, the bot DMs you:

- **Task reminders:** when a task's reminder time arrives, and when its
  deadline does if it has a time. Subtasks count too. The DM has three
  buttons: **Complete** (like `/tdc`, subtasks included, a repeat moves to its
  next date), **Snooze 1h** and **Tomorrow 9am** (9am in your link's
  timezone). Snoozing moves the reminder, never the deadline. Once pressed, the
  DM says what happened and the buttons go. Only you can press them.
- **Google Calendar events:** 10 minutes before each timed event on your
  primary calendar, with its time, location and Meet link. All-day events and
  ones you declined are skipped. Needs Google Calendar connected (see the main
  README). If Google stops accepting the connection, you get one DM saying so
  and event reminders pause until you reconnect.
- **Overdue tasks:** at 9am in your link's timezone, a list of open tasks past
  their deadline, with their numbers. Nothing is sent when none are.

Settings → Discord Bot → Reminders by DM switches each one off, and sets how
long before an event (5, 10, 15, 30 or 60 minutes). They go to the Discord
account you linked most recently.

Each reminder is sent once, even across restarts. One that's more than an hour
late (the bot or app was down) is skipped rather than sent; overdue tasks
still show up in the next morning's list. The bot asks the app for due
reminders every `REMINDER_POLL_SECONDS`, and the app asks Google for the next
hour of events at most every 5 minutes per person, so an event added less than
5 minutes before its reminder can be missed. Discord only lets the bot DM you
if you share a server with it and allow DMs from that server's members.

## Messages from Claude

The MCP tool `message_me_on_discord` lets Claude DM you through the bot, for
example when a long task finishes. The app queues the message and the bot asks
for new ones every `MESSAGE_POLL_SECONDS`, then sends each as a DM that starts
with an @mention of you. It goes to the Discord account you linked most
recently, at most 5 an hour.

Discord only lets the bot DM you if you share a server with it and allow DMs
from that server's members. When a DM fails, the bot retries on every poll and
the app drops the message once it's an hour old. The failure shows up in the
admin page's error log.

## Timezones

Discord exposes no timezone, and one bot serves people in several of them, so
there is no bot-wide setting. Each link records the timezone of the browser
that redeemed its code, and that is the zone your logged times and the day they
fall on are read in. The Settings page shows which zone a link carries;
re-linking from a machine in another zone changes it. Links made before this
existed show no zone and fall back to the calendar's own.

## Setting up the Discord application

1. Go to https://discord.com/developers/applications and hit **New Application**.
2. **Bot** -> **Reset Token**, copy the token into `DISCORD_BOT_TOKEN` in `.env`.
3. On the same page, turn on **Message Content Intent** under *Privileged
   Gateway Intents*. Without it every message reads as empty and `/fetch`
   finds nothing.
4. **OAuth2** -> **URL Generator**: tick the `bot` and `applications.commands`
   scopes, then the `View Channels`, `Send Messages`, `Read Message History`,
   `Pin Messages` and `Add Reactions` bot permissions. `Pin Messages` is for
   the list in your home channel, and `Add Reactions` for the ✅ on typed
   commands (without it the bot replies "done ✅" instead). Add `Manage
   Messages` too if you want typed commands deleted once they've run.
   Open the generated URL to add the bot to a server. Repeat for as many
   servers as you like — the bot registers its commands globally and keys
   everything off Discord user IDs, not servers.

## Running it

In Docker, alongside the app (see the repo's `docker-compose.yml`):

```bash
docker compose up -d discord-bot
```

Standalone, against a local `npm run dev` calendar:

```bash
cd bot
npm install
npm run dev
```

`npm run dev` reads the repo's own `.env`, so put `DISCORD_BOT_TOKEN`,
`DISCORD_BOT_SECRET` and `CALENDAR_API_URL=http://localhost:3000` there
alongside `SECRET_KEY`.

## Environment

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `DISCORD_BOT_TOKEN` | yes | — | Bot token from the Discord developer portal. |
| `DISCORD_BOT_SECRET` | yes | — | Shared secret; must match the app's. |
| `CALENDAR_API_URL` | no | `http://app:4000` | Where the bot reaches the calendar. |
| `CALENDAR_PUBLIC_URL` | no | `CALENDAR_API_URL` | URL used in links shown to people. |
| `CALENDAR_TIMEZONE` | no | `America/Los_Angeles` | Zone the scraped times are read in. |
| `FETCH_MAX_MESSAGES` | no | `10000` | How far back `/fetch` will look for a marker. |
| `FETCH_POST_MARKER` | no | `true` | Kill switch for markers across the whole bot. Individual accounts opt out with `/marker`. |
| `MARKER_POLL_SECONDS` | no | `15` | How often it checks for newly approved batches. |
| `TODO_POLL_SECONDS` | no | `15` | How often it checks for task changes made in the web app, to update the pinned lists. |
| `MESSAGE_POLL_SECONDS` | no | `15` | How often it checks for messages Claude queued with `message_me_on_discord`. |
| `REMINDER_POLL_SECONDS` | no | `30` | How often it checks for [reminder DMs](#reminder-dms) that are due. |
