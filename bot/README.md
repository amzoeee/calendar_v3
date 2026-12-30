# trackurtime Discord bot

A "go fetch" bot: it reads your shorthand log lines out of a Discord channel
and stages them in trackurtime as pending events, which you then approve in
the web UI. Nothing it does writes to your events directly.

## Commands

| Command | What it does |
| --- | --- |
| `/link` | Gives you a one-time code to connect this Discord account to a trackurtime account. |
| `/profile` | Shows your linked trackurtime account, Discord username, timezone, `/remind-log` and `/remind-fetch` settings, and whether a `---` is posted after approving. |
| `/fetch [date] [merge] [military] [lookback]` | Reads back through the channel until it hits a `---` marker, takes your lines that start with a valid time, and stages them. |
| `/marker on:true\|false` | Choose whether a `---` gets posted in the channel after you approve a staged log. |
| `/delete-marker [lookback]` | Deletes the newest `---` in the channel, for when one went up by mistake, so the next `/fetch` reads past it again. |
| `/log name` | Posts `<current time> name` in the channel as a log line, e.g. `2:30pm study`. |
| `/manual-fetch [date] [merge] [lookback]` | Same scan as `/fetch`, but prints the lines back to you instead of staging anything. For copy-pasting somewhere else. |
| `/debug-fetch [date] [merge] [military] [user] [lookback]` | Server admins only. Same scan as `/fetch`, but takes lines from `user` (or from everyone if left empty) and lists the events they would make, with their calculated times, links to the messages they came from, and a link to the `---` the scan stopped at. Stages nothing; times are read in **your** link's timezone. |
| `/clear` | Throws away every event you have staged but not approved yet, same as discarding in the web UI. The reply to a `/fetch` also has a button that does this. |
| `/channel-access [role-name]` | Make the channel it's run in public or private, share it with specific people, or block specific people (blocking wins). Pre-filled pickers show the current lists; shared people get a viewer role, auto-created with a random nine-digit name, and `role-name` renames it. Admins always see every channel (see below). |
| `/remind-log length [persistent]` | Pings you in this channel whenever you go `length` without a log line here. `length:off` turns it off. |
| `/remind-fetch length [persistent]` | Pings you in this channel whenever you go `length` without running `/fetch`. `length:off` turns it off. |

All replies are ephemeral — only you see them — except `/log`'s line, which is
posted to the channel.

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

## `/channel-access`

Run it in a log channel and the bot shows whether the channel is public or
private, who it's shared with, who's blocked — and two people-pickers and a
button to change that:

- **share with…** — opens pre-filled with the current shared list. Add or
  remove chips and submit; the selection replaces the list, so deselecting
  someone is how they're removed. Shared people can see the channel even
  while it's private.
- **block…** — same, for people who can never see it. Blocking wins over
  sharing: blocking someone takes them off the shared list (and the viewer
  role off them). The bot refuses to block you (you'd lock yourself out) or
  itself (`/fetch` has to read the channel); you two can always see it and
  never appear in the lists.
- **make it private** / **make it public** — one button showing whichever
  applies: private means only you, your shared list, the bot and admins see
  the channel; public means the whole server does (minus the blocked list).
  The lists survive the toggle.

### A named viewer role

The first time you share the channel with someone, the bot creates a
viewer role for the channel, grants it view access, and hands it to everyone
on the list — so who can see your channel reads as a role on their profiles
rather than a pile of anonymous permission entries. The role starts out
named a random nine-digit number, so the name says nothing about the channel
or whose it is; rename it to something of your own whenever you like with
`/channel-access role-name:log crew` (everyone holding it keeps their
access). Leaving the list takes the role back off. `role-name` on a channel
with no viewer role yet creates it under your name directly, skipping the
number.

The bot stores nothing: "the viewer role" is simply the one ordinary role the
channel grants view access to. If several roles qualify it says so and asks
you to tidy up by hand, and with none everything behaves as before, through
per-person entries. Naming a role needs the bot to have the server-wide
**Manage Roles** permission with its own role sitting above the viewer role
(bot-created roles start at the bottom, so that's automatic unless someone
reorders them).

### What it can and can't change

It edits the channel's own permission overwrites, so the result is exactly
what you'd get doing it by hand in the channel settings — just without digging
through them. Two Discord facts it can't change:

- **Admins see every channel.** The Administrator permission bypasses channel
  permissions, so hiding a channel from an admin does nothing; the bot says so
  when you try. The closest thing is for the admin to mute the channel
  themselves (right-click it → Notification Settings → Mute) — muting is a
  personal client setting no bot can flip for someone else.
- **Who may run it.** The command defaults to members with **Manage
  Channels**, since hiding channels is a moderation power. To let each person
  manage their own log channel, a server admin can open the command up per
  member or per channel under **Server Settings → Integrations → the bot →
  `/channel-access`**.

The bot itself needs **Manage Permissions** (the Manage Roles permission) on
the channel to apply changes; it asks for it by name when it's missing.

## How `/fetch` decides what to take

It pages back through channel history 100 messages at a time, expanding the
search until it finds a `---` marker or reaches `FETCH_MAX_MESSAGES` (or the
command's `lookback` option, up to 50000) — and it says so when it stops at
that limit, since there may be more log above. From
everything newer than that marker it keeps only **your own** messages' lines
that start with a valid shorthand time (`9`, `930`, `0930`, `1430`, optionally
followed by `am`/`pm`), in chronological order. Any line opening with three or more dashes
counts as a marker if you or the bot posted it; someone else's `---` (timed or
not) is read past, so it can't cut your log short.

A line whose name is `^n`, like `415 ^2`, copies the name of your log line
`n` lines back, and `.` is short for `^1`, your previous line. Only your own
lines count, and it looks above the marker when it has to. With `merge` on
(the default), `410 research` then `415 .` becomes one research event ending
at 415; `410 research`, `412 lunch`, `415 ^2` is research, lunch, research.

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

If a `---` went up too early, `/delete-marker` removes the newest one `/fetch`
would stop at for you, so other people's markers are skipped. Only markers the
bot posted can be deleted this way; it links you to one you typed so you can
delete it yourself.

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
   scopes, then the `Send Messages` and `Read Message History` bot permissions.
   Add `Manage Roles` too if you want `/channel-access` to work (it edits
   channel permission overwrites, which is what that permission gates).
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
