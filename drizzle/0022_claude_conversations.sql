CREATE TABLE `claude_conversation_messages` (
	`discord_message_id` text PRIMARY KEY NOT NULL,
	`conversation_id` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `claude_conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `claude_conversations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`session_id` text NOT NULL,
	`is_public` integer NOT NULL,
	`answered_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `claude_conversations_answered_at_idx` ON `claude_conversations` (`answered_at`);