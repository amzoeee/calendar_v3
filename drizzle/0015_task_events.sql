CREATE TABLE `task_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`task_id` integer NOT NULL,
	`kind` text NOT NULL,
	`source` text,
	`token_id` integer,
	`at` text NOT NULL,
	`snapshot` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_events_user_at_idx` ON `task_events` (`user_id`,`at`);--> statement-breakpoint
-- Backfill (by hand): a `created` event for every task from its created_at, and
-- a `completed` event for every task_completions row. Source is null: nobody
-- recorded where these came from.
--
-- tasks.created_at is UTC (CURRENT_TIMESTAMP) but `at` is Pacific wall clock.
-- SQLite has no time zones, so the CASE applies the US daylight-saving rule:
-- Pacific daylight time runs from the second Sunday of March, 10:00 UTC, to
-- the first Sunday of November, 09:00 UTC.
--
-- A completion's title and due come from its own snapshot; the rest is the
-- task as it stands now, the best there is.
WITH `tasks_now` AS (
	SELECT *,
		coalesce(`created_at`, CURRENT_TIMESTAMP) AS `created_utc`,
		(SELECT json_group_array(g.`name`) FROM `task_tags` tt JOIN `tags` g ON g.`id` = tt.`tag_id` WHERE tt.`task_id` = `tasks`.`id`) AS `tag_names`
	FROM `tasks`
)
INSERT INTO `task_events` (`user_id`, `task_id`, `kind`, `at`, `snapshot`)
SELECT `user_id`, `task_id`, `kind`, `at`, `snapshot`
FROM (
	SELECT
		t.`user_id`, t.`id` AS `task_id`, 'created' AS `kind`, 0 AS `kind_order`,
		CASE
			WHEN t.`created_utc` >= date(strftime('%Y', t.`created_utc`) || '-03-01', 'weekday 0', '+7 days') || ' 10:00:00'
				AND t.`created_utc` < date(strftime('%Y', t.`created_utc`) || '-11-01', 'weekday 0') || ' 09:00:00'
			THEN datetime(t.`created_utc`, '-7 hours')
			ELSE datetime(t.`created_utc`, '-8 hours')
		END AS `at`,
		json_object(
			'title', CASE WHEN t.`counter_value` IS NULL THEN t.`title` ELSE replace(t.`title`, '{n}', t.`counter_value`) END,
			'board_id', t.`board_id`, 'board', b.`name`, 'tags', json(t.`tag_names`),
			'due', t.`due_datetime`, 'due_has_time', json(CASE WHEN t.`due_has_time` THEN 'true' ELSE 'false' END),
			'repeat', t.`rrule`, 'starred', json(CASE WHEN t.`is_starred` THEN 'true' ELSE 'false' END)
		) AS `snapshot`
	FROM `tasks_now` t
	LEFT JOIN `task_boards` b ON b.`id` = t.`board_id`
	UNION ALL
	SELECT
		c.`user_id`, c.`task_id`, 'completed', 1, c.`completed_at`,
		json_object(
			'title', c.`title_snapshot`,
			'board_id', t.`board_id`, 'board', b.`name`, 'tags', json(t.`tag_names`),
			'due', c.`due_snapshot`, 'due_has_time', json(CASE WHEN t.`due_has_time` THEN 'true' ELSE 'false' END),
			'repeat', t.`rrule`, 'starred', json(CASE WHEN t.`is_starred` THEN 'true' ELSE 'false' END)
		)
	FROM `task_completions` c
	JOIN `tasks_now` t ON t.`id` = c.`task_id`
	LEFT JOIN `task_boards` b ON b.`id` = t.`board_id`
)
ORDER BY `at`, `kind_order`, `task_id`;
