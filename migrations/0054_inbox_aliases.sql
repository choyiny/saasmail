CREATE TABLE `inbox_aliases` (
	`alias` text PRIMARY KEY NOT NULL,
	`inbox` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `inbox_aliases_inbox_idx` ON `inbox_aliases` (`inbox`);