CREATE TABLE `seller_account` (
	`photographer_id` char(25) NOT NULL,
	`stripe_account_id` varchar(255) NOT NULL,
	`status` enum('details_needed','pending','active','restricted') NOT NULL DEFAULT 'details_needed',
	`details_due` boolean NOT NULL DEFAULT true,
	`status_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `seller_account_photographer_id` PRIMARY KEY(`photographer_id`),
	CONSTRAINT `seller_account_stripe_account_id_unique` UNIQUE(`stripe_account_id`)
);
--> statement-breakpoint
ALTER TABLE `photographer` ADD `online_payment` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `photographer` ADD `payment_instructions` varchar(2000);--> statement-breakpoint
ALTER TABLE `seller_account` ADD CONSTRAINT `seller_account_photographer_id_photographer_id_fk` FOREIGN KEY (`photographer_id`) REFERENCES `photographer`(`id`) ON DELETE cascade ON UPDATE no action;