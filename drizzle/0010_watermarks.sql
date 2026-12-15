CREATE TABLE `watermark` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`name` varchar(60) NOT NULL,
	`kind` enum('text','logo') NOT NULL,
	`text` varchar(60),
	`font` varchar(60),
	`colour` char(7),
	`logo_key` varchar(255),
	`position` enum('top-left','top','top-right','left','centre','right','bottom-left','bottom','bottom-right','tiled') NOT NULL,
	`size` tinyint unsigned NOT NULL,
	`opacity` tinyint unsigned NOT NULL,
	`version` char(12) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `watermark_id` PRIMARY KEY(`id`),
	CONSTRAINT `watermark_id_photographer` UNIQUE(`id`,`photographer_id`)
);
--> statement-breakpoint
ALTER TABLE `album` ADD `watermark_id` char(25);--> statement-breakpoint
ALTER TABLE `photo` ADD `watermark_version` char(12);--> statement-breakpoint
ALTER TABLE `photo` ADD `watermark_preview_key` varchar(255);--> statement-breakpoint
ALTER TABLE `photo` ADD `watermark_thumb_key` varchar(255);--> statement-breakpoint
ALTER TABLE `watermark` ADD CONSTRAINT `watermark_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `watermark_photographer` ON `watermark` (`photographer_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `album` ADD CONSTRAINT `album_watermark_fk` FOREIGN KEY (`watermark_id`,`photographer_id`) REFERENCES `watermark`(`id`,`photographer_id`) ON DELETE no action ON UPDATE no action;