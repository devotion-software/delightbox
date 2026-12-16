CREATE TABLE `billing_customer` (
	`photographer_id` char(25) NOT NULL,
	`stripe_customer_id` varchar(255) NOT NULL,
	`payment_method_id` varchar(255),
	`card_brand` varchar(30),
	`card_last4` char(4),
	`card_exp_month` tinyint unsigned,
	`card_exp_year` smallint unsigned,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `billing_customer_photographer_id` PRIMARY KEY(`photographer_id`),
	CONSTRAINT `billing_customer_stripe_customer_id_unique` UNIQUE(`stripe_customer_id`)
);
--> statement-breakpoint
CREATE TABLE `invoice` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`month` char(7) NOT NULL,
	`average_bytes` bigint unsigned NOT NULL,
	`amount_pence` int unsigned NOT NULL,
	`status` enum('free','pending','open','paid','failed','action_required','void','uncollectible') NOT NULL,
	`collection` enum('card','email'),
	`stripe_invoice_id` varchar(255),
	`number` varchar(60),
	`hosted_url` varchar(1000),
	`pdf_url` varchar(1000),
	`last_event_at` datetime(3),
	`send_attempts` tinyint unsigned NOT NULL DEFAULT 0,
	`last_error` varchar(500),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `invoice_id` PRIMARY KEY(`id`),
	CONSTRAINT `invoice_stripe_invoice_id_unique` UNIQUE(`stripe_invoice_id`),
	CONSTRAINT `invoice_photographer_month` UNIQUE(`photographer_id`,`month`)
);
--> statement-breakpoint
CREATE TABLE `stripe_event` (
	`id` varchar(255) NOT NULL,
	`type` varchar(100) NOT NULL,
	`received_at` datetime(3) NOT NULL,
	CONSTRAINT `stripe_event_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `billing_customer` ADD CONSTRAINT `billing_customer_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `invoice` ADD CONSTRAINT `invoice_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `invoice_status` ON `invoice` (`status`);