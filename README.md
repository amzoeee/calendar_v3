# trackurtime

Live at [calendar.geodesync.com](https://calendar.geodesync.com).

trackurtime is a personal time-tracking app you run on your own computer (or server). Log what you did on a daily or weekly calendar, from Discord, or through an AI assistant over MCP, then see where the time went on the stats and lifetime pages. It also has color-coded tags, to-do lists and ICS import/export.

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

To set up the bot, which imports your log from a Discord channel:

1. Create an application in the
   [Discord developer portal](https://discord.com/developers/applications). On
   its **Bot** page, turn on **Message Content Intent** and copy the token.
2. Under **OAuth2 → URL Generator**, tick the `bot` and `applications.commands`
   scopes and the `Send Messages` and `Read Message History` permissions, then
   open the generated URL to add the bot to your server.
3. In `.env`, set `DISCORD_BOT_TOKEN` to the token and `DISCORD_BOT_SECRET` to
   a random string, generated the same way as `SECRET_KEY`.
4. In `docker-compose.yml`, uncomment the `discord-bot` service and set its
   `CALENDAR_PUBLIC_URL` to your app's address. Then start both:

   ```bash
   docker compose up -d app discord-bot
   ```

5. In Discord, run `/link` and open the link it replies with to connect your
   account.

See [bot/README.md](bot/README.md) for the commands, running it without Docker,
and every environment variable.

---

## MCP server

The app serves an [MCP](https://modelcontextprotocol.io) server at `/api/mcp`,
so Claude (or any MCP client) can read and edit your events and
tasks, and answer questions about where your time went.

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
| `list_boards` | Task lists, called boards here, in the app's order |
| `list_tasks` | Open tasks with their subtasks, optionally for one board or with recently completed ones |
| `get_task` | One task, open or completed |
| `get_task_activity` | Task changes in a time range, with totals and counts by day, board, tag or source |
| `add_task` | Adds a task or subtask |
| `update_task` | Changes a task's details, or moves it to another board or parent |
| `complete_task` | Ticks off a task and its subtasks; a repeating task moves on to its next due date |
| `uncomplete_task` | Unticks a task, or undoes a `complete_task` |
| `delete_task` | Deletes a task and its subtasks |
| `restore_tasks` | Puts back what `delete_task` removed |
| `get_account` | The token's account and timezone |
| `set_timezone` | Changes the token's timezone |

Writes apply immediately, with no pending review and no undo in the app. Each
write tool returns the previous values or the deleted events so Claude can put
them back.

### Database

Tokens live in the `mcp_tokens` table, added by migration 0011. A database with
Drizzle's migration history picks it up on startup. One built by `drizzle-kit
push` needs it created once by hand:

```bash
sqlite3 <path-to-calendar.db> < drizzle/0011_mcp_tokens.sql
```

---

## Features

| Feature | Description |
|---|---|
| Stats page | Hours by tag for a week, month, quarter or year, with a weekly trend and a weekdays-only toggle |
| Lifetime view | Every event you've logged on one chart (day × time of day). Pick an event or tag to see its average length, usual start time, streaks and hours per month, or rename and retag every match at once |
| Tags | Color-coded labels with subtags; drag to reorder, archive old ones |
| Discord log import and bot | Paste a log from Discord, or have the bot fetch it from a channel with `/fetch`. Events wait for your approval before they count. The bot can also post log lines (`/log`) and remind you to log |
| MCP server | Let Claude read, log and edit events, tags and tasks, review pending imports and report time spent |
| ICS import/export | Move events to and from Google Calendar, Apple Calendar and other apps |
| Tasks | Multiple to-do lists with subtasks, deadlines, reminders and repeats; due tasks show on the calendar |
| Admin page | Feature usage, error log and password resets, for the users in `ADMIN_USERNAMES` |

## Screenshots

![Lifetime view: every logged event by day and time of day](docs/screenshots/lifetime.webp)

![Stats page: a year of hours by tag, one bar per month](docs/screenshots/stats-year.webp)

![Stats page: the last 6 months, one bar per week](docs/screenshots/stats-trend.webp)
