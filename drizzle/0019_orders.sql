CREATE TABLE `client_order` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`album_id` char(25) NOT NULL,
	`number` int unsigned NOT NULL,
	`token_hash` char(64) NOT NULL,
	`buyer_email` varchar(254) NOT NULL,
	`buyer_name` varchar(200) NOT NULL,
	`album_title` varchar(200) NOT NULL,
	`status` enum('checkout','awaiting_payment','paid','in_progress','sent','refunded','cancelled') NOT NULL,
	`payment` enum('online','offline') NOT NULL,
	`total_pence` int unsigned NOT NULL,
	`stripe_account_id` varchar(255),
	`stripe_session_id` varchar(255),
	`stripe_payment_intent_id` varchar(255),
	`paid_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `client_order_id` PRIMARY KEY(`id`),
	CONSTRAINT `client_order_token_hash_unique` UNIQUE(`token_hash`),
	CONSTRAINT `client_order_stripe_session_id_unique` UNIQUE(`stripe_session_id`),
	CONSTRAINT `client_order_number` UNIQUE(`photographer_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `client_order_item` (
	`id` char(25) NOT NULL,
	`order_id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`kind` enum('photo','album') NOT NULL,
	`photo_id` char(25),
	`filename` varchar(255),
	`price_pence` int unsigned NOT NULL,
	`position` int unsigned NOT NULL,
	CONSTRAINT `client_order_item_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `client_order` ADD CONSTRAINT `client_order_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `client_order_item` ADD CONSTRAINT `client_order_item_order_id_client_order_id_fk` FOREIGN KEY (`order_id`) REFERENCES `client_order`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `client_order_album` ON `client_order` (`album_id`,`status`);--> statement-breakpoint
CREATE INDEX `client_order_status` ON `client_order` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `client_order_item_order` ON `client_order_item` (`order_id`,`position`);