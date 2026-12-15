CREATE TABLE `email_outbox` (
	`id` char(25) NOT NULL,
	`kind` varchar(40) NOT NULL,
	`priority` tinyint unsigned NOT NULL,
	`to_address` varchar(320) NOT NULL,
	`subject` varchar(255) NOT NULL,
	`html` mediumtext,
	`text` mediumtext,
	`wipe_at` datetime(3),
	`status` enum('queued','sending','sent','failed') NOT NULL DEFAULT 'queued',
	`attempts` tinyint unsigned NOT NULL DEFAULT 0,
	`next_attempt_at` datetime(3) NOT NULL,
	`claim_token` char(25),
	`locked_until` datetime(3),
	`provider_id` varchar(100),
	`last_error` varchar(500),
	`photographer_id` char(25),
	`sent_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `email_outbox_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `rate_limit` (
	`key_hash` char(64) NOT NULL,
	`window_start` bigint unsigned NOT NULL,
	`count` int unsigned NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	CONSTRAINT `rate_limit_pk` PRIMARY KEY(`key_hash`,`window_start`)
);
--> statement-breakpoint
ALTER TABLE `email_outbox` ADD CONSTRAINT `email_outbox_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `email_outbox_due` ON `email_outbox` (`status`,`priority`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `email_outbox_sent_at` ON `email_outbox` (`sent_at`);--> statement-breakpoint
CREATE INDEX `email_outbox_claim` ON `email_outbox` (`claim_token`);--> statement-breakpoint
CREATE INDEX `rate_limit_expires` ON `rate_limit` (`expires_at`);