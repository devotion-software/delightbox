ALTER TABLE `album` ADD `portfolio_position` int unsigned;--> statement-breakpoint
ALTER TABLE `photographer` ADD `portfolio_enabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `photographer` ADD `portfolio` json;