import { sqliteTable, text, integer, unique, uniqueIndex, primaryKey, index } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  // Whether a task added in the web app shows in the person's Discord home
  // channel. Off by default: a task is private until someone says otherwise.
  newTasksPublic: integer('new_tasks_public').notNull().default(0),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
});

export const tags = sqliteTable('tags', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  color: text('color').notNull(),
  orderIndex: integer('order_index').notNull(),
  userId: integer('user_id').notNull().references(() => users.id),
  isArchived: integer('is_archived').notNull().default(0),
  // Which pickers this tag appears in: event | task | both. Existing tags
  // default to 'both' so nothing disappears when tasks arrive.
  scope: text('scope').notNull().default('both'),
  // Subtags: one level only — a tag with a parent can't have children. Enforced
  // in actions (assertTagNesting), not the schema, like tasks.parentId.
  parentId: integer('parent_id'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => ({
  nameUserUnique: unique().on(t.name, t.userId),
}));

export const events = sqliteTable('events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  startDatetime: text('start_datetime').notNull(),
  endDatetime: text('end_datetime').notNull(),
  title: text('title').notNull(),
  description: text('description'),
  tag: text('tag'),
  userId: integer('user_id').notNull().references(() => users.id),
  recurrenceId: text('recurrence_id'),
  rrule: text('rrule'),
  originalStart: text('original_start'),
  isPending: integer('is_pending').notNull().default(0),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
});

// ==========================================
// Tasks
// ==========================================

export const taskBoards = sqliteTable('task_boards', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  orderIndex: integer('order_index').notNull(),
  // manual | alpha | created | remind | deadline
  sortMode: text('sort_mode').notNull().default('manual'),
  // Where a task added from a view across every board (All tasks, Starred)
  // lands. At most one per user; with none set the first board stands in, so
  // existing accounts need no backfill.
  isDefault: integer('is_default').notNull().default(0),
  userId: integer('user_id').notNull().references(() => users.id),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
});

// A single table for tasks and subtasks: `parentId` is a self-reference, so the
// shape is a tree of any depth. Only one level of nesting is *allowed* today —
// that limit lives in MAX_TASK_DEPTH (src/lib/tasks.ts), not in the schema, so
// lifting it later doesn't need a migration. `orderIndex` is scoped to
// (boardId, parentId): siblings order among themselves, not board-wide.
//
// The deadline/reminder/recurrence columns are declared here but not yet
// written by any action — creating the table once is kinder to the deployed
// SQLite file than four ALTERs across the phases that fill them in.
export const tasks = sqliteTable('tasks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id),
  boardId: integer('board_id').notNull().references(() => taskBoards.id),
  parentId: integer('parent_id'),
  depth: integer('depth').notNull().default(0),
  orderIndex: integer('order_index').notNull(),

  title: text('title').notNull(),
  description: text('description'),

  // Pacific wall-clock strings, same convention as events.
  dueDatetime: text('due_datetime'),
  dueHasTime: integer('due_has_time').notNull().default(0),
  // "As soon as possible": no date, sorts ahead of every dated deadline.
  // Exclusive with dueDatetime.
  dueAsap: integer('due_asap').notNull().default(0),

  // Materialised from the offset below whenever the deadline changes, so the
  // reminder scheduler stays a plain indexed comparison.
  remindAt: text('remind_at'),
  remindOffsetMinutes: integer('remind_offset_minutes'),
  remindOffsetDays: integer('remind_offset_days'),
  remindTimeOfDay: text('remind_time_of_day'),

  isStarred: integer('is_starred').notNull().default(0),
  completedAt: text('completed_at'),

  // Rolling recurrence: one row per series, advanced on completion.
  rrule: text('rrule'),
  counterValue: integer('counter_value'),
  counterEnd: integer('counter_end'),

  // 0 none, 1 low, 2 medium, 3 high, so a plain descending sort puts the
  // most important first.
  priority: integer('priority').notNull().default(0),
  // The number /tdc and /tdr in Discord refer to. Every open top-level task
  // has one, the smallest free for its user, kept until it's completed,
  // removed or nested; assignTaskNumbers keeps this true after every change.
  number: integer('number'),
  // What /tda was typed as, so "Not a date" can re-read it without the dates.
  sourceText: text('source_text'),
  // The title that text was read as. Not a date compares it with the title
  // now, to leave a task alone once it has been renamed. Null on tasks from
  // before Claude could read /tda, whose title re-reading the text gives.
  sourceTitle: text('source_title'),
  // 1 shows the task in the pinned list in the person's Discord home channel.
  // Private tasks are only in their DM list and the web app.
  isPublic: integer('is_public').notNull().default(0),

  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => ({
  userNumberUnique: uniqueIndex('tasks_user_number_unique').on(t.userId, t.number),
}));

// Keyed by tag id rather than name, so renaming a tag costs nothing here.
// (events.tag stores the name and cascades renames instead — the older
// convention, not one worth repeating.)
export const taskTags = sqliteTable('task_tags', {
  taskId: integer('task_id').notNull().references(() => tasks.id),
  tagId: integer('tag_id').notNull().references(() => tags.id),
}, (t) => ({
  pk: primaryKey({ columns: [t.taskId, t.tagId] }),
}));

// Append-only completion history, and the source of truth for task stats.
// tasks.completedAt is *state* ("is this done right now"); this is *history*.
// The two aren't redundant: a rolling recurring task clears completedAt every
// time it advances, so without this table its past completions would vanish.
export const taskCompletions = sqliteTable('task_completions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id),
  taskId: integer('task_id').notNull().references(() => tasks.id),
  completedAt: text('completed_at').notNull(),
  titleSnapshot: text('title_snapshot').notNull(),
  // The deadline as it stood when this was ticked. A rolling task's current
  // dueDatetime is the *next* occurrence, so comparing a past completion
  // against it would call every recurring task late. Null on rows written
  // before this existed, and on tasks that never had a deadline.
  dueSnapshot: text('due_snapshot'),
  // Whether it was ASAP when ticked. Always counts as on time.
  asapSnapshot: integer('asap_snapshot').notNull().default(0),
});

// Append-only log of what happened to each task, kept for to-do statistics.
// Unlike task_completions it outlives the task: task_id is a plain number with
// no foreign key, and deleting a task never touches these rows. Each row holds
// the task as it stood at that moment, so a removed task can still be counted
// by board, tag or priority.
//
// `at` is a Pacific wall-clock string (SERVER_TIMEZONE), the same convention as
// tasks.completed_at and task_completions.completed_at. Rows from before this
// table existed were backfilled by migration 0021, with null source.
//
// An undo writes its own row rather than erasing one: unticking writes
// `uncompleted`, and bringing a deleted task back writes `restored`.
export const TASK_EVENT_KINDS = ['created', 'completed', 'uncompleted', 'removed', 'restored'] as const;
export const TASK_EVENT_SOURCES = ['web', 'discord', 'claude', 'duet', 'mcp'] as const;

export const taskEvents = sqliteTable('task_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  taskId: integer('task_id').notNull(),
  kind: text('kind', { enum: TASK_EVENT_KINDS }).notNull(),
  // Where the change came from, when the caller knew: web, discord (slash or
  // typed), claude (/claude, cl, or Claude reading /tda), duet (MCP add_task
  // with from_duet), mcp (any other token client). Null when unknown.
  source: text('source', { enum: TASK_EVENT_SOURCES }),
  at: text('at').notNull(),

  // The task at that moment. The title has its {n} counter filled in.
  title: text('title').notNull(),
  boardId: integer('board_id'),
  boardName: text('board_name'),
  priority: integer('priority').notNull().default(0),
  dueDatetime: text('due_datetime'),
  dueHasTime: integer('due_has_time').notNull().default(0),
  dueAsap: integer('due_asap').notNull().default(0),
  rrule: text('rrule'),
  isPublic: integer('is_public').notNull().default(0),
  parentId: integer('parent_id'),
  depth: integer('depth').notNull().default(0),
  // JSON array of tag names.
  tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
}, (t) => ({
  userAtIdx: index('task_events_user_at_idx').on(t.userId, t.at),
}));

// ==========================================
// Discord bot
// ==========================================

// A confirmed Discord account -> calendar account pairing. One row per Discord
// user (the bot only ever knows a snowflake), so linking a Discord account to a
// second calendar account replaces the first pairing rather than duplicating it.
export const discordLinks = sqliteTable('discord_links', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  discordUserId: text('discord_user_id').notNull().unique(),
  discordUsername: text('discord_username'),
  userId: integer('user_id').notNull().references(() => users.id),
  // The zone the bot's logs are read in, captured from the browser that
  // redeemed the code — Discord exposes no timezone of its own, and a bot
  // serving several people cannot have one setting for all of them. Null on
  // links made before this existed; those fall back to the server's zone.
  timeZone: text('time_zone'),
  // Whether the bot closes off a channel with `---` once this person approves
  // a batch. Per link rather than per bot: one person wanting the watermark
  // shouldn't impose it on everyone else sharing the bot.
  postMarker: integer('post_marker').notNull().default(1),
  // /remind-log and /remind-fetch. Null minutes means off; pings go to the
  // channel the reminder was set in.
  remindLogMinutes: integer('remind_log_minutes'),
  remindLogChannelId: text('remind_log_channel_id'),
  remindFetchMinutes: integer('remind_fetch_minutes'),
  remindFetchChannelId: text('remind_fetch_channel_id'),
  // 0 pings once and waits for the next log or /fetch; 1 repeats every interval.
  remindLogPersistent: integer('remind_log_persistent').notNull().default(1),
  remindFetchPersistent: integer('remind_fetch_persistent').notNull().default(1),
  // Where typed tda/tdc/tdr/tdl work and the public to-do list is pinned:
  // the channel /link was last run in.
  homeChannelId: text('home_channel_id'),
  // The two pinned lists. The channel one records which channel it was
  // posted in, so a new home channel can tell it to move. Its error is why
  // the bot couldn't pin there, kept so it's said once rather than every time.
  todoPinChannelId: text('todo_pin_channel_id'),
  todoPinMessageId: text('todo_pin_message_id'),
  todoPinError: text('todo_pin_error'),
  todoDmPinMessageId: text('todo_dm_pin_message_id'),
  todoPinVersion: integer('todo_pin_version').notNull().default(0),
  todoPinSyncedVersion: integer('todo_pin_synced_version').notNull().default(0),
  todoPinSyncedDay: text('todo_pin_synced_day'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
});

// Short-lived codes handed out by `/link` in Discord and redeemed while signed
// in to the calendar. Holding the code proves control of the Discord account;
// redeeming it from a session proves control of the calendar account. Rows are
// deleted on redemption and on expiry, so this table stays near-empty.
export const discordLinkCodes = sqliteTable('discord_link_codes', {
  code: text('code').primaryKey(),
  discordUserId: text('discord_user_id').notNull(),
  discordUsername: text('discord_username'),
  // The server channel /link was run in, which becomes the home channel.
  // Null from a DM, where the link keeps the home channel it had.
  homeChannelId: text('home_channel_id'),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
});

// One row per batch the bot staged, remembering which channel it came from so
// the `---` marker can be posted there *after* the user approves the batch —
// posting it at stage time would close off a log that might still be discarded.
// Resolved by the approve/discard actions and swept by age, so this table stays
// near-empty too.
export const discordStages = sqliteTable('discord_stages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id),
  discordChannelId: text('discord_channel_id').notNull(),
  // Set when the user approves; until then this batch is still in limbo.
  approvedAt: text('approved_at'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
});

// Messages the MCP tool message_me_on_discord queued for the bot to DM. The bot
// polls for undelivered ones, like the `---` markers. Rows stay after delivery
// so the hourly cap can count them, and are swept once they're an hour old.
export const discordMessages = sqliteTable('discord_messages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id),
  discordUserId: text('discord_user_id').notNull(),
  text: text('text').notNull(),
  deliveredAt: text('delivered_at'),
  // ISO 8601, written by the app rather than CURRENT_TIMESTAMP, so the hourly
  // window compares like with like.
  createdAt: text('created_at').notNull(),
}, (t) => ({
  userCreatedIdx: index('discord_messages_user_created_idx').on(t.userId, t.createdAt),
}));

// ==========================================
// Usage analytics
// ==========================================

// One row per use of a feature, for the admin page. Records which feature,
// never what was in it (no titles or log text). `userId` is null for bot
// commands from unlinked Discord accounts.
export const usageEvents = sqliteTable('usage_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  // Small JSON object, e.g. {"mobile":true}.
  props: text('props'),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
}, (t) => ({
  createdAtIdx: index('usage_events_created_at_idx').on(t.createdAt),
}));

// Server-side errors from the app and the Discord bot, for the admin page.
// `userId` is whoever triggered it, when known.
export const errorLogs = sqliteTable('error_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  source: text('source', { enum: ['app', 'bot'] }).notNull(),
  // Route path or bot command, e.g. "/api/discord/stage" or "/fetch".
  location: text('location'),
  message: text('message').notNull(),
  stack: text('stack'),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
}, (t) => ({
  createdAtIdx: index('error_logs_created_at_idx').on(t.createdAt),
}));

// ==========================================
// MCP
// ==========================================

// Personal access tokens for the MCP server at /api/mcp. Only a SHA-256 of the
// token is kept; the prefix is stored so Settings can tell tokens apart.
export const mcpTokens = sqliteTable('mcp_tokens', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  tokenPrefix: text('token_prefix').notNull(),
  // The zone tool inputs and outputs are read in. Changeable from Settings or
  // the set_timezone tool, so moving zones doesn't need a new token.
  timeZone: text('time_zone').notNull(),
  lastUsedAt: text('last_used_at'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
});

// ==========================================
// Google Calendar
// ==========================================

// One Google account per user, connected from Settings, that the MCP server's
// calendar tools write to. Planned events live in Google only; nothing here
// copies them into `events`, which records time actually spent.
export const googleCalendarConnections = sqliteTable('google_calendar_connections', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  // Sealed with src/lib/secret-box.ts, never stored in the clear.
  refreshToken: text('refresh_token').notNull(),
  // The calendar's own name for itself; for a primary calendar, the account's email.
  accountName: text('account_name'),
  calendarId: text('calendar_id').notNull().default('primary'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
});

// ==========================================
// Claude
// ==========================================

// Claude in Discord (/tda reading and /claude), run on each person's own
// Claude plan. The token is from `claude setup-token`, sealed with
// src/lib/secret-box.ts and never sent back to the browser.
export const claudeSettings = sqliteTable('claude_settings', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  token: text('token'),
  // Claude is on for this person when there is a token and this is 1.
  enabled: integer('enabled').notNull().default(1),
  // Model ids: one reads /tda lines, the other answers /claude.
  tdaModel: text('tda_model').notNull().default('claude-haiku-5-5'),
  chatModel: text('chat_model').notNull().default('claude-opus-5-5'),
  // Set while the person is signed in with Claude (a claude.ai login kept in
  // their Claude folder, which Claude Code renews). Used instead of the token.
  loginEmail: text('login_email'),
  // Their claude.ai connectors as last listed, with which ones are on: JSON,
  // see features/claude/server/connectors.ts.
  connectors: text('connectors').notNull().default('[]'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
});

// A /claude or typed `cl` conversation, so a reply to one of Claude's answers
// continues it. Claude Code keeps the conversation itself (session_id) in the
// person's Claude folder for a little over 30 minutes; the row stays a week,
// so a later reply can still be told that it started a new one.
export const claudeConversations = sqliteTable('claude_conversations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sessionId: text('session_id').notNull(),
  // 1 while every turn was in the home channel; one private turn makes it 0
  // for good, so it never continues in public.
  isPublic: integer('is_public').notNull(),
  // When Claude last answered in it. ISO 8601.
  answeredAt: text('answered_at').notNull(),
}, (t) => ({
  answeredAtIdx: index('claude_conversations_answered_at_idx').on(t.answeredAt),
}));

// The Discord messages that carry each answer of a typed `cl`, which a reply
// points at. /claude's answers are only shown to the person, so they carry a
// Reply button with the conversation's id instead.
export const claudeConversationMessages = sqliteTable('claude_conversation_messages', {
  discordMessageId: text('discord_message_id').primaryKey(),
  conversationId: integer('conversation_id').notNull().references(() => claudeConversations.id, { onDelete: 'cascade' }),
});

// ==========================================
// Discord DM reminders
// ==========================================

// Which reminders the bot DMs a person, set in Settings → Discord Bot. No
// row means the defaults: everything on, calendar events 10 minutes ahead.
export const dmReminderSettings = sqliteTable('dm_reminder_settings', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  // A DM when a task's reminder time or timed deadline arrives.
  taskReminders: integer('task_reminders').notNull().default(1),
  // Minutes before a Google Calendar event; null is off.
  calendarLeadMinutes: integer('calendar_lead_minutes').default(10),
  // The 9am list of overdue tasks.
  overdueDigest: integer('overdue_digest').notNull().default(1),
  // When Google stopped accepting the calendar connection (it is deleted
  // then), so the bot says so once. ISO 8601.
  calendarRevokedAt: text('calendar_revoked_at'),
});

// Every reminder DM claimed for sending, so none goes out twice, across
// restarts too. `key` names what it was for, e.g. "task:12:due:2026-12-13
// 17:00:00", "event:abc:2026-12-13T10:00:00Z" or "digest:2026-12-13". Swept
// after two days, long past the point where a key could come up again.
export const dmRemindersSent = sqliteTable('dm_reminders_sent', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  // ISO 8601.
  sentAt: text('sent_at').notNull(),
}, (t) => ({
  userKeyUnique: uniqueIndex('dm_reminders_sent_user_key_unique').on(t.userId, t.key),
  sentAtIdx: index('dm_reminders_sent_sent_at_idx').on(t.sentAt),
}));
