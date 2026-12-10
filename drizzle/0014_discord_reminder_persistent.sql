ALTER TABLE `discord_links` ADD `remind_log_persistent` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `discord_links` ADD `remind_fetch_persistent` integer DEFAULT 1 NOT NULL;