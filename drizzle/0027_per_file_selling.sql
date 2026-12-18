CREATE TABLE `print_upload` (
	`photo_id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`key` varchar(255) NOT NULL,
	`bytes` bigint unsigned NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `print_upload_photo_id` PRIMARY KEY(`photo_id`)
);
--> statement-breakpoint
ALTER TABLE `photo` ADD `downloadable` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `photo` ADD `printable` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `photo` ADD `print_key` varchar(255);--> statement-breakpoint
ALTER TABLE `photo` ADD `print_bytes` bigint unsigned;--> statement-breakpoint
ALTER TABLE `photo` ADD `print_width` int unsigned;--> statement-breakpoint
ALTER TABLE `photo` ADD `print_height` int unsigned;--> statement-breakpoint
ALTER TABLE `photo` ADD `print_backed_up_at` datetime(3);--> statement-breakpoint
ALTER TABLE `print_upload` ADD CONSTRAINT `print_upload_photo_id_photo_id_fk` FOREIGN KEY (`photo_id`) REFERENCES `photo`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `print_upload_photographer` ON `print_upload` (`photographer_id`);--> statement-breakpoint
CREATE INDEX `print_upload_created` ON `print_upload` (`created_at`);