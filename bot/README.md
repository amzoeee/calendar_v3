# trackurtime Discord bot

A "go fetch" bot: it reads your shorthand log lines out of a Discord channel
and stages them in trackurtime as pending events, which you then approve in
the web UI. Nothing it does writes to your events directly. It also adds,
completes and lists trackurtime tasks, see [To-dos](#to-dos).

## Commands

| Command | What it does |
| --- | --- |
| `/link` | Gives you a one-time code to connect this Discord account to a trackurtime account. |
| `/profile` | Shows your linked trackurtime account, Discord username, timezone, `/remind-log` and `/remind-fetch` settings, whether a `---` is posted after approving, and where your to-do list is pinned. |
| `/fetch [date] [merge] [military] [lookback]` | Reads back through the channel until it hits a `---` marker, takes your lines that start with a valid time, and stages them. |
| `/marker on:true\|false` | Choose whether a `---` gets posted in the channel after you approve a staged log. |
| `/delete-marker [lookback]` | Deletes the newest `---` in the channel, for when one went up by mistake, so the next `/fetch` reads past it again. |
| `/log name` | Posts `<current time> name` in the channel as a log line, e.g. `2:30pm study`. |
| `/manual-fetch [date] [merge] [lookback]` | Same scan as `/fetch`, but prints the lines back to you instead of staging anything. For copy-pasting somewhere else. |
| `/debug-fetch [date] [merge] [military] [user] [lookback]` | Server admins only. Same scan as `/fetch`, but takes lines from `user` (or from everyone if left empty) and lists the events they would make, with their calculated times, links to the messages they came from, and a link to the `---` the scan stopped at. Stages nothing; times are read in **your** link's timezone. |
| `/clear` | Throws away every event you have staged but not approved yet, same as discarding in the web UI. The reply to a `/fetch` also has a button that does this. |
| `/remind-log length [persistent]` | Pings you in this channel whenever you go `length` without a log line here. `length:off` turns it off. |
| `/remind-fetch length [persistent]` | Pings you in this channel whenever you go `length` without running `/fetch`. `length:off` turns it off. |
| `/tda task` | Adds a task, e.g. `/tda essay fri 5pm !h #reading ~school`. |
| `/tdc number` | Completes task `number`. Autocompletes your open tasks. |
| `/tdr number` | Removes task `number` without completing it. Autocompletes too. |
| `/tdl` | Lists your open tasks. |
| `/todo-pin where:here\|dm\|off` | Keeps a pinned copy of your list in this channel, in a DM with the bot, or nowhere. |
| `/claude ask` | Asks Claude to answer a question or make changes, e.g. `/claude move my essay to friday and add gym every mon 7am`. See [Claude](#claude). |

All replies are ephemeral — only you see them — except `/log`'s line and the
`/todo-pin` list, which are posted to the channel.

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

Every open top-level task has a number, shown in `/tdl` and used by `/tdc` and
`/tdr`. A task keeps its number until it's completed or removed, and a new
task takes the smallest free one, so numbers stay short. Tasks added in the web
app get numbers too. A repeating task keeps its number when completed, since
it moves to its next date rather than closing. `/tdc` also completes the task's
subtasks, like ticking it in the web app.

`/tdl` sorts high priority first, then by deadline, with undated tasks last.

### The pinned list

`/todo-pin where:here` posts your list in the channel and pins it.
`where:dm` does the same in a DM with the bot, so only you see it.
`where:off` deletes it. Running it again moves the list and deletes the old
one. The bot edits the message whenever a task changes: at once for changes
made from Discord, and within `TODO_POLL_SECONDS` for changes made in the web
app. It also redraws at your midnight so "Today" and "Tomorrow" stay right. If
someone deletes the message, the bot posts and pins a new one on the next
change.

In a server, the bot needs **View Channel**, **Send Messages** and **Pin
Messages** in that channel. Discord split Pin Messages off Manage Messages in
August 2025 and has required it since February 23, 2026; if it's missing,
`/todo-pin` says so and pins nothing.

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

With Claude on, `/tda` also has Claude read the line, so phrasing the fixed
rules don't know can still get a date. Claude fills in the same things the rules do and only uses boards and tags you
have. If it can't (the plan's usage limit is reached, the token stopped
working, it took too long, or its answer didn't check out), the task is added
with the fixed rules and the reply ends with a small line saying why, e.g.
`read with the fixed rules: your Claude plan's usage limit is reached, resets
3:45pm`. The "not a date" button works the same either way.

Without a token, `/claude` replies with how to set one up: run `claude
setup-token` on your computer and paste the token in Settings → Claude in
Discord. The main README's [Claude in Discord](../README.md#claude-in-discord)
section has the details.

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
   scopes, then the `Send Messages`, `Read Message History` and `Pin Messages`
   bot permissions (`Pin Messages` is only needed for `/todo-pin` in a server).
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
| `TODO_POLL_SECONDS` | no | `15` | How often it checks for task changes made in the web app, to update pinned lists. |
| `MESSAGE_POLL_SECONDS` | no | `15` | How often it checks for messages Claude queued with `message_me_on_discord`. |
