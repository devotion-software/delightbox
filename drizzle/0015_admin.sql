CREATE TABLE `admin_action` (
	`id` char(25) NOT NULL,
	`admin_email` varchar(320) NOT NULL,
	`action` varchar(40) NOT NULL,
	`photographer_id` char(25),
	`album_id` char(25),
	`report_id` char(25),
	`reason` varchar(1000),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `admin_action_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `content_report` (
	`id` char(25) NOT NULL,
	`album_id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`category` enum('illegal','child_safety','copyright','privacy','other') NOT NULL,
	`details` text NOT NULL,
	`reporter_email` varchar(320),
	`status` enum('open','resolved') NOT NULL DEFAULT 'open',
	`resolved_by` varchar(320),
	`resolved_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `content_report_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `album` ADD `taken_down_at` datetime(3);--> statement-breakpoint
ALTER TABLE `album` ADD `takedown_reason` varchar(1000);--> statement-breakpoint
ALTER TABLE `photographer` ADD `suspended_at` datetime(3);--> statement-breakpoint
ALTER TABLE `photographer` ADD `suspend_reason` varchar(1000);--> statement-breakpoint
CREATE INDEX `admin_action_photographer` ON `admin_action` (`photographer_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `content_report_status` ON `content_report` (`status`,`created_at`);