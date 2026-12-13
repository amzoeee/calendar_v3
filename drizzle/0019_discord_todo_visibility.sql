ALTER TABLE `discord_link_codes` ADD `home_channel_id` text;--> statement-breakpoint
ALTER TABLE `discord_links` ADD `home_channel_id` text;--> statement-breakpoint
ALTER TABLE `discord_links` ADD `todo_pin_error` text;--> statement-breakpoint
ALTER TABLE `discord_links` ADD `todo_dm_pin_message_id` text;--> statement-breakpoint
UPDATE `discord_links` SET `todo_dm_pin_message_id` = `todo_pin_message_id`, `todo_pin_channel_id` = NULL, `todo_pin_message_id` = NULL WHERE `todo_pin_private` = 1;--> statement-breakpoint
UPDATE `discord_links` SET `home_channel_id` = `todo_pin_channel_id` WHERE `todo_pin_channel_id` IS NOT NULL;--> statement-breakpoint
UPDATE `discord_links` SET `todo_pin_synced_day` = NULL;--> statement-breakpoint
ALTER TABLE `discord_links` DROP COLUMN `todo_pin_private`;--> statement-breakpoint
ALTER TABLE `tasks` ADD `is_public` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `new_tasks_public` integer DEFAULT 0 NOT NULL;