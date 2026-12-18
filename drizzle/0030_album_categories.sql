CREATE TABLE `album_category` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`name` varchar(60) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `album_category_id` PRIMARY KEY(`id`),
	CONSTRAINT `album_category_id_photographer` UNIQUE(`id`,`photographer_id`),
	CONSTRAINT `album_category_name` UNIQUE(`photographer_id`,`name`)
);
--> statement-breakpoint
CREATE TABLE `album_category_link` (
	`album_id` char(25) NOT NULL,
	`category_id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	CONSTRAINT `album_category_link_album_id_category_id_pk` PRIMARY KEY(`album_id`,`category_id`)
);
--> statement-breakpoint
ALTER TABLE `album_category` ADD CONSTRAINT `album_category_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `album_category_link` ADD CONSTRAINT `album_category_link_album_fk` FOREIGN KEY (`album_id`,`photographer_id`) REFERENCES `album`(`id`,`photographer_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `album_category_link` ADD CONSTRAINT `album_category_link_category_fk` FOREIGN KEY (`category_id`,`photographer_id`) REFERENCES `album_category`(`id`,`photographer_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `album_category_link_category` ON `album_category_link` (`category_id`);