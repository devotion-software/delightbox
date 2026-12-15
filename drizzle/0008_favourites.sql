CREATE TABLE `favourite` (
	`list_id` char(25) NOT NULL,
	`photo_id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `favourite_list_id_photo_id_pk` PRIMARY KEY(`list_id`,`photo_id`)
);
--> statement-breakpoint
CREATE TABLE `favourite_list` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`album_id` char(25) NOT NULL,
	`email` varchar(254),
	`token_hash` char(64),
	`name` varchar(80),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `favourite_list_id` PRIMARY KEY(`id`),
	CONSTRAINT `favourite_list_token_hash_unique` UNIQUE(`token_hash`),
	CONSTRAINT `favourite_list_id_photographer` UNIQUE(`id`,`photographer_id`),
	CONSTRAINT `favourite_list_album_email` UNIQUE(`album_id`,`email`)
);
--> statement-breakpoint
ALTER TABLE `favourite` ADD CONSTRAINT `favourite_photo_id_photo_id_fk` FOREIGN KEY (`photo_id`) REFERENCES `photo`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `favourite` ADD CONSTRAINT `favourite_list_fk` FOREIGN KEY (`list_id`,`photographer_id`) REFERENCES `favourite_list`(`id`,`photographer_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `favourite_list` ADD CONSTRAINT `favourite_list_album_fk` FOREIGN KEY (`album_id`,`photographer_id`) REFERENCES `album`(`id`,`photographer_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `favourite_photo` ON `favourite` (`photo_id`);