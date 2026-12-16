CREATE TABLE `deletion_code` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`code_hash` char(64) NOT NULL,
	`attempts` tinyint unsigned NOT NULL DEFAULT 0,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `deletion_code_id` PRIMARY KEY(`id`),
	CONSTRAINT `deletion_code_photographer_id_unique` UNIQUE(`photographer_id`)
);
--> statement-breakpoint
ALTER TABLE `deletion_code` ADD CONSTRAINT `deletion_code_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `deletion_code_expires` ON `deletion_code` (`expires_at`);