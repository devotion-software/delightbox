ALTER TABLE `client_order` ADD `status_changed_at` datetime(3);--> statement-breakpoint
ALTER TABLE `client_order` ADD `refunded_at` datetime(3);--> statement-breakpoint
ALTER TABLE `client_order` ADD `refunded_pence` int unsigned DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `client_order` ADD `stripe_refund_id` varchar(255);--> statement-breakpoint
CREATE INDEX `client_order_payment_intent` ON `client_order` (`stripe_payment_intent_id`);