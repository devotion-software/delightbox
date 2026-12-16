CREATE TABLE `usage_snapshot` (
	`photographer_id` char(25) NOT NULL,
	`day` date NOT NULL,
	`bytes` bigint unsigned NOT NULL,
	`taken_at` datetime(3) NOT NULL,
	CONSTRAINT `usage_snapshot_pk` PRIMARY KEY(`photographer_id`,`day`)
);
--> statement-breakpoint
ALTER TABLE `usage_snapshot` ADD CONSTRAINT `usage_snapshot_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;