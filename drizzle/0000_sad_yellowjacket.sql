CREATE TABLE `growth_record` (
	`space` text NOT NULL,
	`kind` text NOT NULL,
	`id` text NOT NULL,
	`owner` text NOT NULL,
	`peer` text NOT NULL,
	`tag` text NOT NULL,
	`at` integer NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`space`, `kind`, `id`),
	CONSTRAINT "growth_json" CHECK(json_valid("growth_record"."data"))
);
--> statement-breakpoint
CREATE INDEX `growth_owner` ON `growth_record` (`space`,`kind`,`owner`,`at`);--> statement-breakpoint
CREATE INDEX `growth_peer` ON `growth_record` (`space`,`kind`,`peer`,`at`);--> statement-breakpoint
CREATE INDEX `growth_due` ON `growth_record` (`space`,`kind`,`tag`,`at`);--> statement-breakpoint
CREATE TABLE `growth_revision` (
	`space` text PRIMARY KEY NOT NULL,
	`rev` integer NOT NULL,
	CONSTRAINT "growth_epoch" CHECK("growth_revision"."rev" >= 0)
);
