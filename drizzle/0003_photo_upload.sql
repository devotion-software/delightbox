CREATE TABLE `photo_upload` (
	`photo_id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`fingerprint` varchar(100) NOT NULL,
	`preview_bytes` int unsigned NOT NULL,
	`thumb_bytes` int unsigned NOT NULL,
	`multipart_id` varchar(255),
	`part_bytes` int unsigned,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `photo_upload_photo_id` PRIMARY KEY(`photo_id`)
);
--> statement-breakpoint
ALTER TABLE `photo_upload` ADD CONSTRAINT `photo_upload_photo_id_photo_id_fk` FOREIGN KEY (`photo_id`) REFERENCES `photo`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `photo_upload_photographer` ON `photo_upload` (`photographer_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `photo_upload_created` ON `photo_upload` (`created_at`);