CREATE TABLE `client_order_print` (
	`id` char(25) NOT NULL,
	`order_id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`photo_id` char(25) NOT NULL,
	`filename` varchar(255) NOT NULL,
	`product_name` varchar(80) NOT NULL,
	`size_label` varchar(40) NOT NULL DEFAULT '',
	`unit` enum('in','cm') NOT NULL,
	`width_tenths` smallint unsigned NOT NULL,
	`height_tenths` smallint unsigned NOT NULL,
	`unit_pence` int unsigned NOT NULL,
	`quantity` smallint unsigned NOT NULL,
	`price_pence` int unsigned NOT NULL,
	`crop_x` int unsigned NOT NULL,
	`crop_y` int unsigned NOT NULL,
	`crop_w` int unsigned NOT NULL,
	`crop_h` int unsigned NOT NULL,
	`position` int unsigned NOT NULL,
	CONSTRAINT `client_order_print_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `client_order` ADD `postage_pence` int unsigned DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `client_order` ADD `print_copies` int unsigned DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `client_order` ADD `ship_name` varchar(200);--> statement-breakpoint
ALTER TABLE `client_order` ADD `ship_line1` varchar(200);--> statement-breakpoint
ALTER TABLE `client_order` ADD `ship_line2` varchar(200);--> statement-breakpoint
ALTER TABLE `client_order` ADD `ship_city` varchar(100);--> statement-breakpoint
ALTER TABLE `client_order` ADD `ship_county` varchar(100);--> statement-breakpoint
ALTER TABLE `client_order` ADD `ship_postcode` varchar(16);--> statement-breakpoint
ALTER TABLE `client_order` ADD `ship_country` char(2);--> statement-breakpoint
ALTER TABLE `client_order_print` ADD CONSTRAINT `client_order_print_order_id_client_order_id_fk` FOREIGN KEY (`order_id`) REFERENCES `client_order`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `client_order_print_order` ON `client_order_print` (`order_id`,`position`);