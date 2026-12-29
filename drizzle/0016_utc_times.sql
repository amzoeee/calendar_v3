-- Stored times become UTC; they were Pacific wall clock (by hand, data only).
--
-- SQLite has no time zones, so the CASE applies the US daylight-saving rule:
-- Pacific daylight time runs from 2:00 on the second Sunday of March to 2:00
-- on the first Sunday of November. 1:00-1:59 that November night happens
-- twice, and reads as the first, as the app always has.
--
-- user_version marks a converted database: a second run changes nothing, and
-- src/db/migrate.ts won't start on one that still holds Pacific times.
--
-- A reminder's time of day becomes the one its owner typed. A day-only
-- deadline is 23:59 for its owner, so its Pacific clock gives their offset.
-- First, while due_datetime is still Pacific.
UPDATE `tasks` SET `remind_time_of_day` = strftime('%H:%M', `remind_time_of_day`,
	'+' || (1439 - CAST(substr(`due_datetime`, 12, 2) AS integer) * 60 - CAST(substr(`due_datetime`, 15, 2) AS integer)) || ' minutes')
WHERE `remind_time_of_day` IS NOT NULL AND `due_datetime` IS NOT NULL AND `due_has_time` = 0
	AND (SELECT `user_version` FROM pragma_user_version) = 0;--> statement-breakpoint
UPDATE `events` SET
	`start_datetime` = datetime(`start_datetime`, CASE
		WHEN `start_datetime` >= date(strftime('%Y', `start_datetime`) || '-03-01', 'weekday 0', '+7 days') || ' 02:00:00'
			AND `start_datetime` < date(strftime('%Y', `start_datetime`) || '-11-01', 'weekday 0') || ' 02:00:00'
		THEN '+7 hours' ELSE '+8 hours' END),
	`end_datetime` = datetime(`end_datetime`, CASE
		WHEN `end_datetime` >= date(strftime('%Y', `end_datetime`) || '-03-01', 'weekday 0', '+7 days') || ' 02:00:00'
			AND `end_datetime` < date(strftime('%Y', `end_datetime`) || '-11-01', 'weekday 0') || ' 02:00:00'
		THEN '+7 hours' ELSE '+8 hours' END),
	`original_start` = datetime(`original_start`, CASE
		WHEN `original_start` >= date(strftime('%Y', `original_start`) || '-03-01', 'weekday 0', '+7 days') || ' 02:00:00'
			AND `original_start` < date(strftime('%Y', `original_start`) || '-11-01', 'weekday 0') || ' 02:00:00'
		THEN '+7 hours' ELSE '+8 hours' END)
WHERE (SELECT `user_version` FROM pragma_user_version) = 0;--> statement-breakpoint
UPDATE `tasks` SET
	`due_datetime` = datetime(`due_datetime`, CASE
		WHEN `due_datetime` >= date(strftime('%Y', `due_datetime`) || '-03-01', 'weekday 0', '+7 days') || ' 02:00:00'
			AND `due_datetime` < date(strftime('%Y', `due_datetime`) || '-11-01', 'weekday 0') || ' 02:00:00'
		THEN '+7 hours' ELSE '+8 hours' END),
	`remind_at` = datetime(`remind_at`, CASE
		WHEN `remind_at` >= date(strftime('%Y', `remind_at`) || '-03-01', 'weekday 0', '+7 days') || ' 02:00:00'
			AND `remind_at` < date(strftime('%Y', `remind_at`) || '-11-01', 'weekday 0') || ' 02:00:00'
		THEN '+7 hours' ELSE '+8 hours' END),
	`completed_at` = datetime(`completed_at`, CASE
		WHEN `completed_at` >= date(strftime('%Y', `completed_at`) || '-03-01', 'weekday 0', '+7 days') || ' 02:00:00'
			AND `completed_at` < date(strftime('%Y', `completed_at`) || '-11-01', 'weekday 0') || ' 02:00:00'
		THEN '+7 hours' ELSE '+8 hours' END)
WHERE (SELECT `user_version` FROM pragma_user_version) = 0;--> statement-breakpoint
UPDATE `task_completions` SET
	`completed_at` = datetime(`completed_at`, CASE
		WHEN `completed_at` >= date(strftime('%Y', `completed_at`) || '-03-01', 'weekday 0', '+7 days') || ' 02:00:00'
			AND `completed_at` < date(strftime('%Y', `completed_at`) || '-11-01', 'weekday 0') || ' 02:00:00'
		THEN '+7 hours' ELSE '+8 hours' END),
	`due_snapshot` = datetime(`due_snapshot`, CASE
		WHEN `due_snapshot` >= date(strftime('%Y', `due_snapshot`) || '-03-01', 'weekday 0', '+7 days') || ' 02:00:00'
			AND `due_snapshot` < date(strftime('%Y', `due_snapshot`) || '-11-01', 'weekday 0') || ' 02:00:00'
		THEN '+7 hours' ELSE '+8 hours' END)
WHERE (SELECT `user_version` FROM pragma_user_version) = 0;--> statement-breakpoint
UPDATE `task_events` SET
	`at` = datetime(`at`, CASE
		WHEN `at` >= date(strftime('%Y', `at`) || '-03-01', 'weekday 0', '+7 days') || ' 02:00:00'
			AND `at` < date(strftime('%Y', `at`) || '-11-01', 'weekday 0') || ' 02:00:00'
		THEN '+7 hours' ELSE '+8 hours' END)
WHERE (SELECT `user_version` FROM pragma_user_version) = 0;--> statement-breakpoint
UPDATE `task_events` SET `snapshot` = json_set(`snapshot`, '$.due', datetime(json_extract(`snapshot`, '$.due'), CASE
		WHEN json_extract(`snapshot`, '$.due') >= date(strftime('%Y', json_extract(`snapshot`, '$.due')) || '-03-01', 'weekday 0', '+7 days') || ' 02:00:00'
			AND json_extract(`snapshot`, '$.due') < date(strftime('%Y', json_extract(`snapshot`, '$.due')) || '-11-01', 'weekday 0') || ' 02:00:00'
		THEN '+7 hours' ELSE '+8 hours' END))
WHERE json_extract(`snapshot`, '$.due') IS NOT NULL AND (SELECT `user_version` FROM pragma_user_version) = 0;--> statement-breakpoint
PRAGMA user_version = 1;
