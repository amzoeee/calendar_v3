CREATE TABLE `claude_settings` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`token` text,
	`enabled` integer DEFAULT 1 NOT NULL,
	`tda_model` text DEFAULT 'claude-haiku-5-5' NOT NULL,
	`chat_model` text DEFAULT 'claude-opus-5-5' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `tasks` ADD `source_title` text;