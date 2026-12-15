CREATE TABLE `uploaded_font` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`name` varchar(60) NOT NULL,
	`object_key` varchar(120) NOT NULL,
	`format` enum('woff2','woff','ttf','otf') NOT NULL,
	`size` int unsigned NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `uploaded_font_id` PRIMARY KEY(`id`),
	CONSTRAINT `uploaded_font_key` UNIQUE(`object_key`)
);
--> statement-breakpoint
ALTER TABLE `uploaded_font` ADD CONSTRAINT `uploaded_font_photographer_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `uploaded_font_photographer` ON `uploaded_font` (`photographer_id`,`created_at`);