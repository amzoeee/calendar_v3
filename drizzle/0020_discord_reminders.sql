CREATE TABLE `dm_reminder_settings` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`task_reminders` integer DEFAULT 1 NOT NULL,
	`calendar_lead_minutes` integer DEFAULT 10,
	`overdue_digest` integer DEFAULT 1 NOT NULL,
	`calendar_revoked_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `dm_reminders_sent` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`key` text NOT NULL,
	`sent_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dm_reminders_sent_user_key_unique` ON `dm_reminders_sent` (`user_id`,`key`);--> statement-breakpoint
CREATE INDEX `dm_reminders_sent_sent_at_idx` ON `dm_reminders_sent` (`sent_at`);