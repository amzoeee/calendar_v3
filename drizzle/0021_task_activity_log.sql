CREATE TABLE `task_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`task_id` integer NOT NULL,
	`kind` text NOT NULL,
	`source` text,
	`at` text NOT NULL,
	`title` text NOT NULL,
	`board_id` integer,
	`board_name` text,
	`priority` integer DEFAULT 0 NOT NULL,
	`due_datetime` text,
	`due_has_time` integer DEFAULT 0 NOT NULL,
	`due_asap` integer DEFAULT 0 NOT NULL,
	`rrule` text,
	`is_public` integer DEFAULT 0 NOT NULL,
	`parent_id` integer,
	`depth` integer DEFAULT 0 NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_events_user_at_idx` ON `task_events` (`user_id`,`at`);--> statement-breakpoint
-- Backfill (written by hand): a `created` event for every task, from its
-- created_at, and a `completed` event for every task_completions row. Source
-- is null: nobody recorded where these came from.
--
-- tasks.created_at is UTC (CURRENT_TIMESTAMP), but task_events.at is Pacific
-- wall-clock like the rest of the app. SQLite has no time zones, so the CASE
-- applies the US daylight-saving rule by hand: Pacific daylight time runs from
-- the second Sunday of March, 10:00 UTC, to the first Sunday of November,
-- 09:00 UTC.
--
-- A completion's title and due date come from its own snapshot; the rest
-- (board, priority, tags, ...) is the task as it stands now, the best there is.
INSERT INTO `task_events` (
	`user_id`, `task_id`, `kind`, `source`, `at`, `title`, `board_id`, `board_name`, `priority`,
	`due_datetime`, `due_has_time`, `due_asap`, `rrule`, `is_public`, `parent_id`, `depth`, `tags`
)
SELECT `user_id`, `task_id`, `kind`, NULL, `at`, `title`, `board_id`, `board_name`, `priority`,
	`due_datetime`, `due_has_time`, `due_asap`, `rrule`, `is_public`, `parent_id`, `depth`, `tags`
FROM (
	SELECT
		t.`user_id`, t.`id` AS `task_id`, 'created' AS `kind`, 0 AS `kind_order`,
		CASE
			WHEN t.`created_utc` >= date(strftime('%Y', t.`created_utc`) || '-03-01', 'weekday 0', '+7 days') || ' 10:00:00'
				AND t.`created_utc` < date(strftime('%Y', t.`created_utc`) || '-11-01', 'weekday 0') || ' 09:00:00'
			THEN datetime(t.`created_utc`, '-7 hours')
			ELSE datetime(t.`created_utc`, '-8 hours')
		END AS `at`,
		CASE WHEN t.`counter_value` IS NULL THEN t.`title` ELSE replace(t.`title`, '{n}', t.`counter_value`) END AS `title`,
		t.`board_id`, b.`name` AS `board_name`, t.`priority`,
		t.`due_datetime`, t.`due_has_time`, t.`due_asap`, t.`rrule`, t.`is_public`, t.`parent_id`, t.`depth`,
		(SELECT json_group_array(g.`name`) FROM `task_tags` tt JOIN `tags` g ON g.`id` = tt.`tag_id` WHERE tt.`task_id` = t.`id`) AS `tags`
	FROM (SELECT *, coalesce(`created_at`, CURRENT_TIMESTAMP) AS `created_utc` FROM `tasks`) t
	LEFT JOIN `task_boards` b ON b.`id` = t.`board_id`
	UNION ALL
	SELECT
		c.`user_id`, c.`task_id`, 'completed', 1,
		c.`completed_at`,
		c.`title_snapshot`,
		t.`board_id`, b.`name`, t.`priority`,
		c.`due_snapshot`, t.`due_has_time`, c.`asap_snapshot`, t.`rrule`, t.`is_public`, t.`parent_id`, t.`depth`,
		(SELECT json_group_array(g.`name`) FROM `task_tags` tt JOIN `tags` g ON g.`id` = tt.`tag_id` WHERE tt.`task_id` = t.`id`)
	FROM `task_completions` c
	JOIN `tasks` t ON t.`id` = c.`task_id`
	LEFT JOIN `task_boards` b ON b.`id` = t.`board_id`
)
ORDER BY `at`, `kind_order`, `task_id`;
