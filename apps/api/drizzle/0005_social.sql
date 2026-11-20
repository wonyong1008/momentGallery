CREATE TABLE "artwork_likes" (
	"artwork_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artwork_likes_artwork_id_user_id_pk" PRIMARY KEY("artwork_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "comment_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comment_id" uuid,
	"kind" text NOT NULL,
	"gallery_id" text,
	"artwork_id" text,
	"comment_body" text NOT NULL,
	"author_name" text NOT NULL,
	"reporter_id" uuid,
	"reason" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"handled_by" uuid,
	"handled_at" timestamp with time zone,
	"resolution_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comment_reports_reason_check" CHECK ("comment_reports"."reason" in ('abuse', 'spam', 'privacy', 'inappropriate', 'other')),
	CONSTRAINT "comment_reports_status_check" CHECK ("comment_reports"."status" in ('received', 'reviewing', 'resolved', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"gallery_id" text NOT NULL,
	"artwork_id" text,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" text,
	"moderation" text DEFAULT 'none' NOT NULL,
	"moderation_reason" text,
	"moderated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comments_kind_check" CHECK ("comments"."kind" in ('artwork', 'guestbook')),
	CONSTRAINT "comments_target_check" CHECK (("comments"."kind" = 'artwork') = ("comments"."artwork_id" is not null)),
	CONSTRAINT "comments_moderation_check" CHECK ("comments"."moderation" in ('none', 'hidden')),
	CONSTRAINT "comments_deleted_by_check" CHECK (("comments"."deleted_at" is null) = ("comments"."deleted_by" is null) and ("comments"."deleted_by" is null or "comments"."deleted_by" in ('author', 'owner')))
);
--> statement-breakpoint
ALTER TABLE "galleries" ADD COLUMN "comments_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "galleries" ADD COLUMN "guestbook_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "artwork_likes" ADD CONSTRAINT "artwork_likes_artwork_id_artworks_id_fk" FOREIGN KEY ("artwork_id") REFERENCES "public"."artworks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artwork_likes" ADD CONSTRAINT "artwork_likes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_reports" ADD CONSTRAINT "comment_reports_comment_id_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."comments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_reports" ADD CONSTRAINT "comment_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_reports" ADD CONSTRAINT "comment_reports_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_gallery_id_galleries_id_fk" FOREIGN KEY ("gallery_id") REFERENCES "public"."galleries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_artwork_id_artworks_id_fk" FOREIGN KEY ("artwork_id") REFERENCES "public"."artworks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artwork_likes_user_idx" ON "artwork_likes" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "comment_reports_status_idx" ON "comment_reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "comment_reports_comment_idx" ON "comment_reports" USING btree ("comment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "comment_reports_open_unique" ON "comment_reports" USING btree ("comment_id","reporter_id") WHERE "comment_reports"."status" in ('received', 'reviewing');--> statement-breakpoint
CREATE INDEX "comments_artwork_idx" ON "comments" USING btree ("artwork_id","created_at","id");--> statement-breakpoint
CREATE INDEX "comments_gallery_idx" ON "comments" USING btree ("gallery_id","kind","created_at","id");--> statement-breakpoint
CREATE INDEX "comments_author_idx" ON "comments" USING btree ("author_id","created_at");