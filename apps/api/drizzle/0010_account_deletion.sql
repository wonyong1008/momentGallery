CREATE TABLE "carried_restrictions" (
	"email_hash" text NOT NULL,
	"kind" text NOT NULL,
	"restriction_ends_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carried_restrictions_email_hash_kind_pk" PRIMARY KEY("email_hash","kind"),
	CONSTRAINT "carried_restrictions_kind_check" CHECK ("carried_restrictions"."kind" in ('chat'))
);
--> statement-breakpoint
CREATE TABLE "pending_file_deletions" (
	"key" text PRIMARY KEY NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reserved_handles" (
	"handle" text PRIMARY KEY NOT NULL,
	"reserved_until" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "carried_restrictions_expires_idx" ON "carried_restrictions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "reserved_handles_until_idx" ON "reserved_handles" USING btree ("reserved_until");