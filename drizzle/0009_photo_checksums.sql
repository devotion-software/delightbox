ALTER TABLE `photo` ADD `crc32` int unsigned;--> statement-breakpoint
CREATE INDEX `photo_checksum_due` ON `photo` (`crc32`,`upload_status`);