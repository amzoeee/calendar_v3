# trackurtime

trackurtime is a personal time-tracking app you run on your own computer (or server). It gives you daily and weekly timeline views, a stats page, color-coded tags, recurring events, event search and ICS import/export.

Built with Next.js, TypeScript, Tailwind CSS, SQLite, and Drizzle ORM.

## What you need before starting

You only need one thing installed: **Node.js** (version 18 or newer).

If you don't have Node.js:

1. Go to https://nodejs.org
2. Download the **LTS** version (the big green button).
3. Run the installer and follow the prompts.
4. When it's done, open a terminal and run `node -v` -- you should see a version number like `v20.x.x`.



## Setup (step by step)

### 1. Clone the repo

```bash
git clone <your-repo-url>
cd calendar_v3
```

### 2. Install dependencies

In your terminal, navigate to the project folder and run:

```bash
npm install
```

This downloads all the libraries the app needs. It may take a minute or two. You'll see a `node_modules` folder appear -- that's normal, don't delete it.

### 3. Create your environment file

The app needs a secret key to keep login sessions secure.

```bash
cp .env.example .env
```

Now open the `.env` file in any text editor. You'll see this line:

```
SECRET_KEY=change-this-to-a-random-64-char-hex-string
```

Replace the value with a random string. You can generate one by running:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Copy the output and paste it as the value of `SECRET_KEY`. The file should look something like:

```
SECRET_KEY=a3f7b2c9d1e84f6a0b5c3d7e9f1a2b4c6d8e0f1a3b5c7d9e1f3a5b7c9d1e3f5
```

Save the file.

### 4. Start the app

```bash
npm run dev
```

Open your browser and go to **http://localhost:3000**.

The first time it runs, the app creates the database file (`calendar.db`) in the project folder and builds its tables. Every later start applies any new migrations, so there is no separate database step to remember.

### 5. Create an account

Go to the register page at **http://localhost:3000/register** and create a username and password. You can then log in and start adding events.

### 6. Run the tests

```bash
npm test
```

Covers the pure logic in `src/lib` and the bot's log parsing. `npm run test:watch` reruns on save.

---

## Migrating from calendar_v2

If you have an existing `calendar.db` file from calendar_v2 (whether it was the Flask version or the Next.js version), you can bring your data over. The database schema is the same between v2 and v3.

### Steps

1. **Find your old database file.** It's called `calendar.db` and lives in the root of your calendar_v2 project folder.

2. **Copy it into the calendar_v3 folder.** Replace the file at the project root:

   ```bash
   cp /path/to/calendar_v2/calendar.db /path/to/calendar_v3/calendar.db
   ```

   (Replace `/path/to/...` with the actual paths on your computer.)

3. **Sync the database schema.** Run this command from inside the calendar_v3 folder to make sure the database has all the tables and columns v3 expects:

   ```bash
   npx drizzle-kit push
   ```

   If it asks you to confirm changes, type `yes`. If the schemas already match (which they should), it will say there's nothing to do.

   A database set up this way has no migration history, so the app leaves it to `drizzle-kit push` from then on and says so in the terminal on startup. Keep running `npx drizzle-kit push` after you pull schema changes.

4. **Start the app** with `npm run dev` and log in with your existing username and password. Your old credentials will work -- the app understands the password format used by both versions.



---

## Backups

The deployed app backs its database up on its own. Every couple of days it
writes a timestamped copy of `calendar.db` to a folder on the server, outside
the calendar folder and outside the Docker volume holding the live database, so
a bad migration or an accidental `docker compose down -v` can't take the copies
with it.

Old backups are **never** deleted -- every snapshot is kept. The database is
small (a few MB), so a year of them is a couple hundred MB.

This only runs in the Docker deployment. Running the app locally with
`npm run dev` never writes backups.

### One-time setup on the server

Create the folder:

```bash
mkdir -p ~/calendar-backups
```

**Leave it owned by your own user.** The container runs as uid 1001, but under
Docker Desktop (macOS/Windows) the write is carried out on the host as *your*
desktop user, so chowning the folder to 1001 takes write access away rather than
granting it. Only on a plain Linux host, where the container writes as its own
uid, do you need:

```bash
sudo chown 1001:1001 ~/calendar-backups   # Linux hosts only, not Docker Desktop
```

Then add the full path to your `.env` (Compose doesn't understand `~`):

```
BACKUP_HOST_DIR=/home/your-user/calendar-backups
```

Bring the stack up and check it took:

```bash
docker compose up -d
docker compose logs app | grep backup
```

You should see `[backup] enabled` on startup, and `[backup] wrote ...` about
half a minute later the first time. Afterwards each start logs either a skip
with the age of the newest backup, or a fresh one once that age passes two days.

If instead it logs `[backup] disabled`, the message names the cause. The two
likely ones:

- **`BACKUP_DIR is not set`** -- the container predates the backup feature.
  Watchtower updates the image but never re-reads `docker-compose.yml`, so it
  keeps recreating the container with its original settings. `git pull &&
  docker compose up -d app` rebuilds it from the current file.
- **`cannot write to BACKUP_DIR`** -- fix the folder's ownership as above, then
  `docker compose restart app`.

### Restoring from a backup

Pick the snapshot you want from `~/calendar-backups`, then swap it in:

```bash
docker compose stop app
docker run --rm -v calendar_v3_calendar-data:/data -v ~/calendar-backups:/backups \
  alpine cp /backups/calendar-20260819-031500.db /data/calendar.db
docker compose up -d app
```

Replace the filename with the backup you chose. Check the volume's real name
with `docker volume ls` first if the stack wasn't started from a folder called
`calendar_v3` -- Compose prefixes volume names with the folder name.

---

## Discord bot

A bot that reads your shorthand log out of a Discord channel so you don't have
to copy and paste it. `/fetch` pages back through the channel until it hits a
`---` marker, takes your lines that start with a valid time, and stages them
as **pending** events — nothing lands in the calendar until you approve it in
the day view, exactly like a pasted log. Once you approve, the bot posts a
`---` of its own so the next `/fetch` starts where that one stopped.
A marker with a time, like `---10am`, restarts tracking from then, so after a
gap in logging `11am sleep` covers 10–11 rather than the whole gap.
`/manual-fetch` runs the same scan but just prints the lines back for copying,
headed with the date so the block pastes straight into the import form.

It also manages your trackurtime tasks: `/tda essay fri 5pm !h #reading`
adds one, reading the date, repeat, priority, tags and list out of the text,
`/tdc 3` completes task 3, `/tdr 3` removes it and `/tdl` lists them. Tasks are
public or private. The channel you run `/link` in becomes your home channel,
where the bot keeps your public tasks pinned and where typing `tda essay fri`
(no slash) adds a public one. A second pinned list in your DM with the bot has
every task. The web app's add-task box reads the same text and shows what it
found before you press Enter. `bot/README.md` has the full syntax. `/claude`
asks Claude to answer or make changes for you, see
[Claude in Discord](#claude-in-discord). The bot also DMs you task reminders
(with Complete and Snooze buttons), upcoming Google Calendar events and a 9am
list of overdue tasks; Settings → Discord Bot turns each off.

Each link records the timezone of the browser that set it up, so several people
in different zones can share one bot and each have their times read correctly.

`bot/README.md` has the full setup: creating the Discord application, the
intents and permissions it needs, and every environment variable. The short
version:

1. Create a Discord application, copy its bot token into `DISCORD_BOT_TOKEN`
   in `.env`, and turn on the **Message Content Intent**.
2. Put a shared secret in `DISCORD_BOT_SECRET` in the same `.env`. The app
   and the bot both read it; with it unset the app's bot endpoints stay off.
3. Uncomment the `discord-bot` service in `docker-compose.yml` and run
   `docker compose up -d discord-bot`.
4. In Discord, run `/link` in the channel you want as your home channel, then
   paste the code it gives you into the **Discord Bot** section of the
   calendar's Settings page.

One bot can serve several servers and several people: commands are registered
globally, and every log is routed by the Discord user who ran `/fetch`.

### Database

The bot adds three tables (`discord_links`, `discord_link_codes`,
`discord_stages`) and one column (`discord_links.time_zone`), in migrations
0004 through 0006. Migration 0015 adds what the task commands need:
`tasks.priority`, `tasks.number`, `tasks.source_text` and the pinned-list
settings on `discord_links`. Migration 0019 adds public and private tasks
(`tasks.is_public`, `users.new_tasks_public`), the home channel
(`discord_links.home_channel_id`, `discord_link_codes.home_channel_id`) and the
second pinned list. Migration 0020 adds the reminder DMs
(`dm_reminder_settings`, `dm_reminders_sent`). Whether a database picks these
up by itself depends on whether it has Drizzle's migration history, which
differs per database — check the one in front of you rather than assuming:

```bash
sqlite3 <path-to-calendar.db> "select count(*) from __drizzle_migrations;"
```

A number means the app applies new migrations on startup and there is nothing
to do. `no such table` means it was built by `drizzle-kit push` — the
calendar_v2 import above produces one of those — so run `npx drizzle-kit push`
against it once instead.

## MCP server

The app serves an [MCP](https://modelcontextprotocol.io) server at `/api/mcp`,
so Claude (or any MCP client) can read and edit your events and answer
questions about where your time went.

1. In Settings → **MCP Server**, name a token and create it. Copy it right
   away; only a hash is stored.
2. Add it to your client. For Claude Code, Settings shows the exact command:

   ```bash
   claude mcp add --transport http trackurtime https://<your-host>/api/mcp --header "Authorization: Bearer <token>"
   ```

Each token reads and writes times in its own timezone, starting with the
browser's that created it. Change it from the token's dropdown in Settings, or
ask Claude to use `set_timezone` while travelling.

| Tool | What it does |
|---|---|
| `get_events` | Events in a time range |
| `get_pending_events` | Imported events waiting for review |
| `search_events` | Same substring search as the header search box, optionally within a range |
| `get_time_stats` | Time spent on an activity or tag, matched the way the Lifetime view does, optionally per day/week/month |
| `list_tags` | Tag names, colors and parents |
| `create_event` | Adds one event |
| `update_events` | Retitles, retags or re-describes many events (or a whole series) at once, or moves one; pending events too |
| `delete_events` | Deletes events or a whole series; pending events too |
| `log_activities` | Adds events from a shorthand log, same format as the import and the Discord bot |
| `approve_pending` | Approves every pending event, like Approve in the import review |
| `discard_pending` | Deletes every pending event, like Discard in the import review |
| `list_tasks` | Open tasks with the numbers the Discord bot shows, in the same order, optionally one board or due before a time. Notes come cut to 200 characters |
| `add_task` | Adds a task from one line of `/tda` shorthand, or from a title and fields (board, tags, priority, due, ASAP, repeat). `notes` fills the task's notes, for links, agendas or context. `from_duet` files it the way Claude Duet's tasks go (see below) |
| `update_task` | Changes a task's title, board, tags, priority, due date, repeat or notes (null clears them) |
| `complete_task` | Ticks a task off like the app does (a repeating one moves to its next date), or unticks it. Finds it by number, id or title |
| `remove_task` | Deletes a task and its subtasks without recording it as done |
| `set_timezone` | Changes the token's timezone |
| `message_me_on_discord` | DMs you on Discord through the bot, with an @mention, up to 1900 characters, at most 5 an hour |

Writes apply immediately, with no pending review and no undo in the app
(`approve_pending` can't be undone over MCP). Each
write tool returns the previous values or the deleted events so Claude can put
them back.

`message_me_on_discord` needs the Discord bot running and your Discord account
linked (see [Discord bot](#discord-bot)). It goes to your most recently linked
account and errors when none is linked, or when you've had 5 in the last hour.

### In claude.ai (and the Claude apps)

A custom connector with an API key works with the same tokens, no OAuth
needed. Claude reaches the server from Anthropic's side, so the app has to be
on the public internet over HTTPS on port 443.

1. Create a token for it in Settings → **MCP Server**.
2. In claude.ai, go to **Customize → Connectors**, click **Add**, then
   **Add custom connector**.
3. Name it `trackurtime` and enter `https://<your-host>/api/mcp` as the URL.
4. For the sign-in, choose **API key**, send it as **Authorization: Bearer**,
   and paste the token. If your dialog has no **API key** option, choose
   **No sign-in** and add a request header `authorization` with the value
   `Bearer <token>`.
5. Click **Add**. The connector then shows up in the Claude desktop and mobile
   apps too.

claude.ai can't change a connector's credential after it's added. To rotate
the token, remove the connector and add it again.

### Claude Duet

Claude Duet has no API of its own, so it uses trackurtime through the
connector above. Settings → **MCP Server** has a standing instruction to paste
into Duet, with a copy button. It asks Duet to:

- add every task that comes up (in chat, in its Tasks tab, or a suggestion you
  accept) with `add_task` and `from_duet`. That puts it on your default board, tagged `#duet` (created the
  first time), private. Adding the same title again while it's open returns
  the open task instead of a second copy.
- close it with `complete_task` by its title once it's done.
- send anything it brings you on its own (a brief, a check-in, a reminder) to
  Discord too, with `message_me_on_discord`.
- call trackurtime's tools without asking, and say so in Duet when one is
  missing or fails.

Every tool has a title and says whether it's read-only or destructive, which
claude.ai uses to decide what needs approval. Set the connector's tool
permissions to **Always allow** in claude.ai for `add_task`, `complete_task`
and `message_me_on_discord`. The server log has one `[mcp]` line per call,
with the tool and the client's user agent, so you can see whether Duet calls
trackurtime while nobody is chatting.

Duet may call these tools while you're away, so their results and errors say
what happened and what to do next, such as not retrying when Discord isn't
linked or the hourly limit is used up. Whether Duet's background runs can use
claude.ai connectors at all isn't documented; if they can't, only what it does
while you're chatting with it reaches trackurtime.

### Database

Tokens live in the `mcp_tokens` table, added by migration 0011, and messages
queued for Discord in `discord_messages`, added by 0015. A database with
Drizzle's migration history picks them up on startup. One built by `drizzle-kit
push` (see the bot's Database section) needs them created once by hand:

```bash
sqlite3 <path-to-calendar.db> < drizzle/0011_mcp_tokens.sql
sqlite3 <path-to-calendar.db> < drizzle/0015_discord_messages.sql
```

## Google Calendar

Each person can connect their own Google Calendar so Claude, through the MCP
server above, can add plans to it and see what's coming up. Planned events stay
in Google: trackurtime's own events record time actually spent, so nothing is
copied between the two.

| Tool | What it does |
|---|---|
| `get_calendar_events` | Google Calendar events in a time range, recurring ones expanded |
| `create_calendar_event` | Adds an event (title, start, end, optional description, location and repeat) and returns its id and link. A repeat is a standard RRULE, e.g. `FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261218`, with optional dates to skip |
| `update_calendar_event` | Changes an event's title, times, description, location or repeat. For one occurrence of a repeating event it changes that occurrence, or the whole series when asked. Returns the event before and after |
| `delete_calendar_event` | Deletes one event by id (one occurrence, or a whole series by the series' id) and returns it in full, so it can be put back |

The tools take and return times the same way as the others, in the token's
timezone. They only show up once the server has the Google settings below, and
until someone connects, they tell Claude to ask them to.

### One-time Google Cloud setup

Done once for the whole server, by whoever runs it, at
[console.cloud.google.com](https://console.cloud.google.com):

1. **Create a project** (any name, e.g. `trackurtime`).
2. **Enable the API:** APIs & Services → Library → search "Google Calendar
   API" → Enable.
3. **Consent screen:** Google Auth Platform → Branding. Name the app
   `trackurtime` and fill in the two email fields. Under Audience, pick **External**.
4. **Scope:** Google Auth Platform → Data Access → Add or remove scopes. Under
   "Manually add scopes" paste
   `https://www.googleapis.com/auth/calendar.events.owned`, then Add to table →
   Update → Save. That's the narrowest scope that can read, add and delete
   events on calendars the person owns; it can't touch their settings, sharing
   or other people's calendars.
5. **Publish it:** Google Auth Platform → Audience → **Publish app**, so the
   status reads **In production**. Leave it in Testing and Google expires every
   connection after 7 days. Don't submit it for verification; that's for apps
   with strangers as users.
6. **OAuth client:** Google Auth Platform → Clients → Create client → Web
   application. Under Authorized redirect URIs add
   `https://calendar.geodesync.com/api/google-calendar/callback` (and
   `http://localhost:3000/api/google-calendar/callback` to try it locally).
   Copy the client ID and secret.
7. **Server settings:** in `.env`, set `GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (the redirect URI from step 6
   for this server) and `ENCRYPTION_KEY` (see `.env.example`), then
   `docker compose up -d app`. With any of the four unset, the feature stays
   off and Settings doesn't show it.

### Connecting

In Settings → **Google Calendar**, click **Connect Google Calendar** and sign
in. Because the app isn't verified, Google first shows "Google hasn't verified
this app": click **Advanced**, then **Go to trackurtime (unsafe)**. Each person
sees this once. Leave the calendar permission ticked on the next screen.

Settings then shows the connected account. **Disconnect** revokes the access at
Google and deletes it here. If Google stops accepting it some other way
(removed at myaccount.google.com/permissions, or the app left in Testing), the
next tool call disconnects it and tells Claude so; connect again from Settings.

Refresh tokens are stored encrypted with `ENCRYPTION_KEY` (AES-256-GCM).
Changing that key makes them unreadable, so everyone would need to connect
again.

### Database

Connections live in the `google_calendar_connections` table, added by
migration 0015. As with the MCP tokens, a database built by `drizzle-kit push`
needs it created once by hand:

```bash
sqlite3 <path-to-calendar.db> < drizzle/0015_google_calendar.sql
```

## Claude in Discord

With Claude on, the bot's `/claude` command answers questions and makes changes
using the MCP server's tools (tasks, tracked time and Google Calendar), reading
any images or PDFs you attach, and
`/tda` (and a typed `tda` in your home channel) has Claude read the line
instead of the fixed rules. Tasks Claude adds are private unless you ask for
your public list, and a typed `tda` still comes out public. Each person's
Claude runs on their own Claude Pro or Max plan, signed in with their Claude
account or through a token from `claude setup-token`. There's no API key and
nothing for the server to set up.

To turn it on, either:

- **Sign in with Claude** in Settings → **Claude in Discord**: open the
  claude.ai link it gives you, sign in, and paste back the code claude.ai
  shows. Claude Code keeps the sign-in in your folder on the server and renews
  it itself. Only this way can Claude read your claude.ai connectors (below).
- Or, on your own computer with [Claude Code](https://code.claude.com)
  installed, run `claude setup-token`, sign in, and paste the token it prints
  (it lasts a year) in the same section. It's stored encrypted with
  `ENCRYPTION_KEY` and never shown again. Without that key set, the section
  says so and can't save a token.

Then link Discord if you haven't (see [Discord bot](#discord-bot)) and try
`/claude what's on my list?`. While you're signed in, the sign-in is used and
any token waits; signing out goes back to the token.

The section's switch turns it off without removing the token or the sign-in. The two pickers
choose the model for each command: Claude Haiku 5.5 reads `/tda` lines by
default (fast, and light on the plan's usage), and Claude Opus 5.5 answers
`/claude`. A model your plan can't use shows up as an error in the reply.

The server runs Claude through the [Claude Agent
SDK](https://code.claude.com/docs/en/agent-sdk/overview), which ships its own
Claude Code binary for Linux and macOS, so the Docker image needs nothing extra.
Claude gets only trackurtime's own tools and the connectors you turn on (below):
no shell, files or web. It sees nothing from the server's environment except
your token or sign-in.

### Connectors

Signed in with Claude, the section lists your claude.ai connectors (Slack,
Gmail, Google Drive and so on, as added at claude.ai), each with a switch, all
off at first. `/claude`, a DM to the bot and a typed `cl` get the ones that are
on, and from those only the tools that read: ones the connector marks
read-only, or, when it doesn't say, ones named to search, read, get, list or
fetch. Nothing that sends, posts, creates, updates or deletes, whatever it
says. The others never load: each connector that's on is passed to Claude Code
by its claude.ai id and address, and nothing else is.

Connectors connect a second or so after Claude Code starts, so a message waits
for them (5 seconds at most). One that fails or needs reconnecting on
claude.ai is left out, and the answer says so in one small line.

In a reply in your home channel, Claude doesn't quote or describe what it read
through a connector; it says what it did, such as "updated task 6 with the
standup details". Claude can put details in a task's notes, which only you
see.

Starting Claude Code takes a few seconds, so the app keeps one started process
waiting per person for each command, and starts the next one as soon as one is
used. Each waiting process holds about 150 MB, so two people with Claude on add
about 600 MB to the app's memory.

When Claude can't read a `/tda` line (the plan's usage limit is reached, the
token stopped working, it took over 30 seconds, or its answer didn't check out
against your boards and tags), the task is still added with the fixed rules and
the reply says why in one small line. A typed `tda` gets the same line in a
short reply under the ✅.

`/claude` and a typed `cl` take images and PDFs too (up to 4 files, images up
to 5 MB, PDFs up to 10 MB, 15 MB together), such as a timetable or a syllabus,
and Claude decides what to do with them. Before it adds, changes or removes
several things at once, it lists what it's about to do and waits for a yes.
The bot downloads the files from Discord and hands them to the app; their
contents are never logged.

Replying to one of Claude's answers continues the conversation for 30 minutes
after that answer. Claude Code keeps each conversation, files and tool results
included, in the person's own folder, and the app deletes it once nobody can
continue it. The folders are `claude/user-<id>` next to the database when
`DATABASE_PATH` is an absolute path (the Docker volume, so a sign-in survives a
new image), else `trackurtime-claude/user-<id>` in the temp directory. A follow-up resumes its conversation in a process started for it,
since the waiting process can't take an earlier conversation; on a Mac that
costs about 60 ms over taking the waiting one.

### Database

Settings live in the `claude_settings` table, added by migration 0018, which
also adds `tasks.source_title` (the title a `/tda` line was read as, which the
"not a date" button checks). A database built by `drizzle-kit push` needs it
run once by hand:

```bash
sqlite3 <path-to-calendar.db> < drizzle/0018_claude.sql
```

Which conversation each answer belongs to is in `claude_conversations` and
`claude_conversation_messages`, added by migration 0022. Rows stay a week, so a
late reply can be told that it started a new conversation. By hand:

```bash
sqlite3 <path-to-calendar.db> < drizzle/0022_claude_conversations.sql
```

Migration 0023 adds `claude_settings.login_email` (set while signed in with
Claude) and `claude_settings.connectors` (the connectors as last listed, and
which are on, as JSON):

```bash
sqlite3 <path-to-calendar.db> < drizzle/0023_claude_connectors.sql
```

---

## Features

| Feature | Description |
|---|---|
| Daily & weekly views | Switch between day and week timelines; zoom in/out with Cmd+/Cmd- |
| Stats page | Weekday breakdown chart and per-tag daily averages over a custom date range, with presets, a weekdays-only toggle, and an active-day count. Switch the averages to a single day's hours per tag, stepping through days, picking one from a calendar, or clicking a weekday bar |
| Lifetime view | Every event you've logged on one chart (day × time of day), colored by tag. Zoom and pan the dates; hover or click an event to highlight others with the same name or a shared part (titles split on `/ + & , and`), with stats like average length, usual start time, streaks and hours per month. Click an event, then rename or retag every match at once |
| Recurring events | Create repeating events; edit/delete a single occurrence or the whole series |
| Event search | Search for events from the view header and jump straight to them |
| Tags | Color-coded labels; drag to reorder; archive old ones |
| Discord log import | Paste a Discord message export to bulk-create events |
| MCP server | Let Claude read, search, log and edit events, review pending imports and report time spent, with per-token timezones |
| Google Calendar | Connect your Google Calendar so Claude can add plans to it and read upcoming ones (see above) |
| Discord bot | `/fetch` in Discord pulls your log lines out of a channel and stages them for approval; `/tda`, `/tdc`, `/tdr` and `/tdl` manage tasks, with pinned lists in your home channel and DMs (see below) |
| ICS import/export | Standard calendar format for sharing with other apps (Google Calendar, Apple Calendar, etc.) |
| Mini month calendar | Jump to any day from a small month view, available on the main calendar and Settings page |

