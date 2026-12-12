ALTER TABLE `discord_links` ADD `todo_pin_channel_id` text;--> statement-breakpoint
ALTER TABLE `discord_links` ADD `todo_pin_message_id` text;--> statement-breakpoint
ALTER TABLE `discord_links` ADD `todo_pin_private` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `discord_links` ADD `todo_pin_version` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `discord_links` ADD `todo_pin_synced_version` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `discord_links` ADD `todo_pin_synced_day` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `priority` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `number` integer;--> statement-breakpoint
ALTER TABLE `tasks` ADD `source_text` text;--> statement-breakpoint
CREATE UNIQUE INDEX `tasks_user_number_unique` ON `tasks` (`user_id`,`number`);