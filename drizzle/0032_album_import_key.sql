ALTER TABLE `album` ADD `import_key` varchar(40);--> statement-breakpoint
CREATE INDEX `album_import_key` ON `album` (`photographer_id`,`import_key`);