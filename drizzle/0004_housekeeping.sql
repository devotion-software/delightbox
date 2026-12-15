CREATE TABLE `scheduled_task` (
	`name` varchar(60) NOT NULL,
	`next_run_at` datetime(3) NOT NULL,
	`lock_token` char(25),
	`locked_until` datetime(3),
	`last_started_at` datetime(3),
	`last_finished_at` datetime(3),
	`last_result` varchar(255),
	`last_error` varchar(1000),
	CONSTRAINT `scheduled_task_name` PRIMARY KEY(`name`)
);
--> statement-breakpoint
CREATE TABLE `storage_deletion` (
	`id` char(25) NOT NULL,
	`object_key` varchar(255) NOT NULL,
	`multipart_id` varchar(255),
	`attempts` tinyint unsigned NOT NULL DEFAULT 0,
	`next_attempt_at` datetime(3) NOT NULL,
	`claim_token` char(25),
	`locked_until` datetime(3),
	`last_error` varchar(500),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `storage_deletion_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `photo` ADD `backed_up_at` datetime(3);--> statement-breakpoint
CREATE INDEX `storage_deletion_due` ON `storage_deletion` (`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `storage_deletion_claim` ON `storage_deletion` (`claim_token`);--> statement-breakpoint
CREATE INDEX `photo_backup_due` ON `photo` (`backed_up_at`,`upload_status`);