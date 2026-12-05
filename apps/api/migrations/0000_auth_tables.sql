CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`account_id` text NOT NULL,
	`password` text,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`scope` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "account_provider" CHECK("account"."provider_id" IN ('credential', 'google')),
	CONSTRAINT "account_no_access_token" CHECK("account"."access_token" IS NULL),
	CONSTRAINT "account_no_refresh_token" CHECK("account"."refresh_token" IS NULL),
	CONSTRAINT "account_no_id_token" CHECK("account"."id_token" IS NULL),
	CONSTRAINT "account_no_scope" CHECK("account"."scope" IS NULL),
	CONSTRAINT "account_no_access_token_expiry" CHECK("account"."access_token_expires_at" IS NULL),
	CONSTRAINT "account_no_refresh_token_expiry" CHECK("account"."refresh_token_expires_at" IS NULL),
	CONSTRAINT "account_created_at_ms" CHECK(typeof("account"."created_at") = 'integer'),
	CONSTRAINT "account_updated_at_ms" CHECK(typeof("account"."updated_at") = 'integer')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_provider_account_unique` ON `account` (`provider_id`,`account_id`);--> statement-breakpoint
CREATE INDEX `account_user_id_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "session_no_ip_address" CHECK("session"."ip_address" IS NULL),
	CONSTRAINT "session_no_user_agent" CHECK("session"."user_agent" IS NULL),
	CONSTRAINT "session_expires_at_ms" CHECK(typeof("session"."expires_at") = 'integer'),
	CONSTRAINT "session_created_at_ms" CHECK(typeof("session"."created_at") = 'integer'),
	CONSTRAINT "session_updated_at_ms" CHECK(typeof("session"."updated_at") = 'integer')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE INDEX `session_expires_at_idx` ON `session` (`expires_at`);--> statement-breakpoint
CREATE INDEX `session_user_id_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`image` text,
	`terms_accepted_at` integer NOT NULL,
	`terms_version` text NOT NULL,
	`language` text NOT NULL,
	`default_currency` text DEFAULT 'EGP' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "user_email_lower_case" CHECK("user"."email" = lower("user"."email")),
	CONSTRAINT "user_email_verified_boolean" CHECK("user"."email_verified" IN (0, 1)),
	CONSTRAINT "user_name_empty" CHECK("user"."name" = ''),
	CONSTRAINT "user_image_null" CHECK("user"."image" IS NULL),
	CONSTRAINT "user_language" CHECK("user"."language" IN ('en', 'ar')),
	CONSTRAINT "user_default_currency" CHECK("user"."default_currency" IN ('EGP', 'USD', 'EUR', 'SAR', 'AED', 'GBP', 'KWD')),
	CONSTRAINT "user_terms_accepted_at_ms" CHECK(typeof("user"."terms_accepted_at") = 'integer'),
	CONSTRAINT "user_created_at_ms" CHECK(typeof("user"."created_at") = 'integer'),
	CONSTRAINT "user_updated_at_ms" CHECK(typeof("user"."updated_at") = 'integer')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "verification_expires_at_ms" CHECK(typeof("verification"."expires_at") = 'integer'),
	CONSTRAINT "verification_created_at_ms" CHECK(typeof("verification"."created_at") = 'integer'),
	CONSTRAINT "verification_updated_at_ms" CHECK(typeof("verification"."updated_at") = 'integer')
);
--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);--> statement-breakpoint
CREATE INDEX `verification_expires_at_idx` ON `verification` (`expires_at`);