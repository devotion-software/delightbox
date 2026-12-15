CREATE TABLE `album_invite` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`album_id` char(25) NOT NULL,
	`email` varchar(254) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `album_invite_id` PRIMARY KEY(`id`),
	CONSTRAINT `album_invite_album_email` UNIQUE(`album_id`,`email`)
);
--> statement-breakpoint
CREATE TABLE `client_code` (
	`id` char(25) NOT NULL,
	`invite_id` char(25) NOT NULL,
	`code_hash` char(64) NOT NULL,
	`attempts` tinyint unsigned NOT NULL DEFAULT 0,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `client_code_id` PRIMARY KEY(`id`),
	CONSTRAINT `client_code_invite_id_unique` UNIQUE(`invite_id`)
);
--> statement-breakpoint
CREATE TABLE `client_session` (
	`id` char(25) NOT NULL,
	`photographer_id` char(25) NOT NULL,
	`album_id` char(25) NOT NULL,
	`token_hash` char(64) NOT NULL,
	`access_version` int unsigned NOT NULL,
	`via` enum('pin','password','email','link') NOT NULL,
	`invite_id` char(25),
	`email` varchar(254),
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `client_session_id` PRIMARY KEY(`id`),
	CONSTRAINT `client_session_token_hash_unique` UNIQUE(`token_hash`)
);
--> statement-breakpoint
ALTER TABLE `album_invite` ADD CONSTRAINT `album_invite_album_fk` FOREIGN KEY (`album_id`,`photographer_id`) REFERENCES `album`(`id`,`photographer_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `client_code` ADD CONSTRAINT `client_code_invite_id_album_invite_id_fk` FOREIGN KEY (`invite_id`) REFERENCES `album_invite`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `client_session` ADD CONSTRAINT `client_session_invite_id_album_invite_id_fk` FOREIGN KEY (`invite_id`) REFERENCES `album_invite`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `client_session` ADD CONSTRAINT `client_session_album_fk` FOREIGN KEY (`album_id`,`photographer_id`) REFERENCES `album`(`id`,`photographer_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `client_code_expires` ON `client_code` (`expires_at`);--> statement-breakpoint
CREATE INDEX `client_session_expires` ON `client_session` (`expires_at`);