CREATE TABLE `gallery_email` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`album_id` char(25) NOT NULL,
	`email` varchar(254) NOT NULL,
	`outbox_id` char(25),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `gallery_email_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `email_outbox` ADD `from_name` varchar(120);--> statement-breakpoint
ALTER TABLE `email_outbox` ADD `reply_to` varchar(254);--> statement-breakpoint
ALTER TABLE `photographer` ADD `logo_width` smallint unsigned;--> statement-breakpoint
ALTER TABLE `photographer` ADD `logo_height` smallint unsigned;--> statement-breakpoint
ALTER TABLE `photographer` ADD `email_subject` varchar(200);--> statement-breakpoint
ALTER TABLE `photographer` ADD `email_message` text;--> statement-breakpoint
ALTER TABLE `gallery_email` ADD CONSTRAINT `gallery_email_album_fk` FOREIGN KEY (`album_id`,`photographer_id`) REFERENCES `album`(`id`,`photographer_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `gallery_email_album` ON `gallery_email` (`album_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `gallery_email_photographer` ON `gallery_email` (`photographer_id`,`created_at`);