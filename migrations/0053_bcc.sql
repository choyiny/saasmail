ALTER TABLE `sent_emails` ADD `bcc` text;--> statement-breakpoint
ALTER TABLE `drafts` ADD `bcc` text;--> statement-breakpoint
-- outbox_emails is not exported from worker/src/db/index.ts, so drizzle-kit
-- does not track it (0030 created it by hand). Retries re-read BCC from here.
ALTER TABLE `outbox_emails` ADD `bcc` text;
