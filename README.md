# trackurtime

trackurtime is a personal time-tracking app you run on your own computer (or server). It gives you daily and weekly timeline views, a stats page, color-coded tags, recurring events, event search and ICS import/export.

Built with Next.js, TypeScript, Tailwind CSS, SQLite, and Drizzle ORM.

## Setup

Requires [Node.js](https://nodejs.org) 20.9 or newer.

1. Clone the repo and install dependencies:

   ```bash
   git clone https://github.com/amzoeee/calendar_v3.git
   cd calendar_v3
   npm install
   ```

2. Create your `.env`:

   ```bash
   cp .env.example .env
   ```

   Set `SECRET_KEY` in it to a random string, which signs the login cookies.
   This generates one:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   The other variables are optional for local use; `.env.example` explains each.

3. Start the app:

   ```bash
   npm run dev
   ```

   The first start creates the database, `calendar.db`, in the project folder.
   Later starts apply any new migrations.

4. Open http://localhost:3000/register and create an account.

To run the tests, use `npm test`, or `npm run test:watch` to rerun on save.

---

## Backups

The Docker deployment copies the database to a folder on the host about every
two days and never deletes old copies. `npm run dev` doesn't write backups.

### Setup

1. Create the folder with `mkdir -p ~/calendar-backups`. On a Linux host, also
   run `sudo chown 1001:1001 ~/calendar-backups` so the container can write to
   it. Skip that on Docker Desktop, where it would block the writes.
2. Set the full path in `.env` (`~` doesn't work here):

   ```
   BACKUP_HOST_DIR=/home/your-user/calendar-backups
   ```

3. Run `docker compose up -d`, then check with
   `docker compose logs app | grep backup`. It should say `[backup] enabled`;
   if it says `[backup] disabled`, the message gives the reason.

### Restoring

Swap in the backup you want, using its filename:

```bash
docker compose stop app
docker run --rm -v calendar_v3_calendar-data:/data -v ~/calendar-backups:/backups \
  alpine cp /backups/calendar-20260819-031500.db /data/calendar.db
docker compose up -d app
```

If the project folder isn't called `calendar_v3`, find the volume's name with
`docker volume ls`.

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
4. In Discord, run `/link`, then paste the code it gives you into the
   **Discord Bot** section of the calendar's Settings page.

One bot can serve several servers and several people: commands are registered
globally, and every log is routed by the Discord user who ran `/fetch`.

### Database

The bot adds three tables (`discord_links`, `discord_link_codes`,
`discord_stages`) and one column (`discord_links.time_zone`), in migrations
0004 through 0006. Whether a database picks them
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
| `unapprove_pending` | Puts an approved import back in pending, like Undo after Approve |
| `discard_pending` | Deletes every pending event, like Discard in the import review |
| `create_tag` | Adds a tag or subtag; picks an unused color if none is given |
| `update_tag` | Renames, recolors, rescopes, reparents or archives a tag |
| `delete_tag` | Deletes a tag and returns the events it was on |
| `set_timezone` | Changes the token's timezone |

Writes apply immediately, with no pending review and no undo in the app. Each
write tool returns the previous values or the deleted events so Claude can put
them back.

### Database

Tokens live in the `mcp_tokens` table, added by migration 0011. A database with
Drizzle's migration history picks it up on startup. One built by `drizzle-kit
push` (see the bot's Database section) needs it created once by hand:

```bash
sqlite3 <path-to-calendar.db> < drizzle/0011_mcp_tokens.sql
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
| Discord bot | `/fetch` in Discord pulls your log lines out of a channel and stages them for approval (see below) |
| ICS import/export | Standard calendar format for sharing with other apps (Google Calendar, Apple Calendar, etc.) |
| Mini month calendar | Jump to any day from a small month view, available on the main calendar and Settings page |

