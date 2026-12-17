CREATE TABLE `print_product` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`name` varchar(80) NOT NULL,
	`position` int unsigned NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `print_product_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `print_size` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`product_id` char(25) NOT NULL,
	`label` varchar(40) NOT NULL DEFAULT '',
	`unit` enum('in','cm') NOT NULL,
	`width_tenths` smallint unsigned NOT NULL,
	`height_tenths` smallint unsigned NOT NULL,
	`price_pence` int unsigned,
	`position` int unsigned NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `print_size_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `photographer` ADD `postage_pence` int unsigned DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `print_product` ADD CONSTRAINT `print_product_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `print_size` ADD CONSTRAINT `print_size_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `print_size` ADD CONSTRAINT `print_size_product_id_print_product_id_fk` FOREIGN KEY (`product_id`) REFERENCES `print_product`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `print_product_photographer` ON `print_product` (`photographer_id`,`position`);--> statement-breakpoint
CREATE INDEX `print_size_product` ON `print_size` (`product_id`,`position`);--> statement-breakpoint
CREATE INDEX `print_size_photographer` ON `print_size` (`photographer_id`);