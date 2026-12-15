CREATE TABLE `album` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`title` varchar(200) NOT NULL,
	`slug` varchar(80) NOT NULL,
	`url_key` char(8) NOT NULL,
	`status` enum('draft','published') NOT NULL DEFAULT 'draft',
	`shoot_date` date,
	`cover_photo_id` char(25),
	`cover_focal_x` tinyint unsigned NOT NULL DEFAULT 50,
	`cover_focal_y` tinyint unsigned NOT NULL DEFAULT 50,
	`design` json NOT NULL,
	`access_mode` enum('share_link','pin','password','invite_emails','invite_link') NOT NULL DEFAULT 'share_link',
	`pin_hash` varchar(255),
	`password_hash` varchar(255),
	`invite_link_token_hash` char(64),
	`invite_link_enabled` boolean NOT NULL DEFAULT false,
	`access_version` int unsigned NOT NULL DEFAULT 1,
	`favourites_enabled` boolean NOT NULL DEFAULT true,
	`download_mode` enum('free','paid','off') NOT NULL DEFAULT 'free',
	`print_orders_enabled` boolean NOT NULL DEFAULT false,
	`keep_location` boolean NOT NULL DEFAULT false,
	`published_at` datetime(3),
	`expires_at` datetime(3),
	`deleted_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `album_id` PRIMARY KEY(`id`),
	CONSTRAINT `album_url_key_unique` UNIQUE(`url_key`),
	CONSTRAINT `album_id_photographer` UNIQUE(`id`,`photographer_id`)
);
--> statement-breakpoint
CREATE TABLE `design_preset` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`name` varchar(80) NOT NULL,
	`design` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `design_preset_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `folder` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`album_id` char(25) NOT NULL,
	`name` varchar(120) NOT NULL,
	`position` int unsigned NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `folder_id` PRIMARY KEY(`id`),
	CONSTRAINT `folder_id_album` UNIQUE(`id`,`album_id`)
);
--> statement-breakpoint
CREATE TABLE `photo` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`album_id` char(25) NOT NULL,
	`folder_id` char(25),
	`position` int unsigned NOT NULL,
	`filename` varchar(255) NOT NULL,
	`mime_type` varchar(100) NOT NULL,
	`width` int unsigned NOT NULL,
	`height` int unsigned NOT NULL,
	`original_bytes` bigint unsigned NOT NULL,
	`original_key` varchar(255) NOT NULL,
	`preview_key` varchar(255) NOT NULL,
	`thumb_key` varchar(255) NOT NULL,
	`taken_at` datetime(3),
	`upload_status` enum('pending','ready') NOT NULL DEFAULT 'pending',
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `photo_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `photographer` (
	`id` char(25) NOT NULL,
	`slug` varchar(60) NOT NULL,
	`business_name` varchar(120) NOT NULL,
	`brand_colour` char(7),
	`logo_key` varchar(255),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `photographer_id` PRIMARY KEY(`id`),
	CONSTRAINT `photographer_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
ALTER TABLE `album` ADD CONSTRAINT `album_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `album` ADD CONSTRAINT `album_cover_photo_id_photo_id_fk` FOREIGN KEY (`cover_photo_id`) REFERENCES `photo`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `design_preset` ADD CONSTRAINT `design_preset_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `folder` ADD CONSTRAINT `folder_album_fk` FOREIGN KEY (`album_id`,`photographer_id`) REFERENCES `album`(`id`,`photographer_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `photo` ADD CONSTRAINT `photo_album_fk` FOREIGN KEY (`album_id`,`photographer_id`) REFERENCES `album`(`id`,`photographer_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `photo` ADD CONSTRAINT `photo_folder_fk` FOREIGN KEY (`folder_id`,`album_id`) REFERENCES `folder`(`id`,`album_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `album_photographer_created` ON `album` (`photographer_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `design_preset_photographer` ON `design_preset` (`photographer_id`);--> statement-breakpoint
CREATE INDEX `folder_album_position` ON `folder` (`album_id`,`position`);--> statement-breakpoint
CREATE INDEX `photo_album_position` ON `photo` (`album_id`,`position`);--> statement-breakpoint
CREATE INDEX `photo_photographer` ON `photo` (`photographer_id`);