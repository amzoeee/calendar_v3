ALTER TABLE `claude_settings` ADD `login_email` text;--> statement-breakpoint
ALTER TABLE `claude_settings` ADD `connectors` text DEFAULT '[]' NOT NULL;