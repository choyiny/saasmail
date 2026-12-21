CREATE TABLE `forward_relay_replies` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`source_message_id` text NOT NULL,
	`from_address` text NOT NULL,
	`outcome` text DEFAULT 'pending' NOT NULL,
	`reason` text,
	`sent_email_id` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `forward_relay_replies_source_unique` ON `forward_relay_replies` (`source_message_id`);--> statement-breakpoint
CREATE INDEX `forward_relay_replies_token_idx` ON `forward_relay_replies` (`token`);--> statement-breakpoint
CREATE TABLE `forward_relays` (
	`token` text PRIMARY KEY NOT NULL,
	`email_id` text NOT NULL,
	`inbox` text NOT NULL,
	`destination` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `forward_relays_email_idx` ON `forward_relays` (`email_id`);--> statement-breakpoint
ALTER TABLE `sender_identities` ADD `forward_reply_mode` text DEFAULT 'direct' NOT NULL;