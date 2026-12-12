CREATE TABLE `google_calendar_connections` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`refresh_token` text NOT NULL,
	`account_name` text,
	`calendar_id` text DEFAULT 'primary' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
