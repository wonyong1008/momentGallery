CREATE TABLE "admin_actions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"admin_id" uuid NOT NULL,
	"admin_name" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"target_label" text DEFAULT '' NOT NULL,
	"action" text NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analytics_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"day" date NOT NULL,
	"type" text NOT NULL,
	"gallery_id" text,
	"artwork_id" text,
	"visitor" text NOT NULL,
	"actor" text NOT NULL,
	"props" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "analytics_events_type_check" CHECK ("analytics_events"."type" in ('gallery_impression', 'gallery_enter', 'gallery_exit', 'artwork_view', 'artwork_expand', 'gallery_search')),
	CONSTRAINT "analytics_events_actor_check" CHECK ("analytics_events"."actor" in ('member', 'guest'))
);
--> statement-breakpoint
CREATE TABLE "analytics_salts" (
	"day" date PRIMARY KEY NOT NULL,
	"salt" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "artwork_daily_stats" (
	"artwork_id" text NOT NULL,
	"gallery_id" text NOT NULL,
	"day" date NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"expands" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "artwork_daily_stats_artwork_id_day_pk" PRIMARY KEY("artwork_id","day")
);
--> statement-breakpoint
CREATE TABLE "artwork_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"artwork_id" text,
	"gallery_id" text,
	"artwork_title" text NOT NULL,
	"reporter_id" uuid,
	"reason" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"handled_by" uuid,
	"handled_at" timestamp with time zone,
	"resolution_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artwork_reports_reason_check" CHECK ("artwork_reports"."reason" in ('copyright', 'inappropriate', 'privacy', 'spam', 'other')),
	CONSTRAINT "artwork_reports_status_check" CHECK ("artwork_reports"."status" in ('received', 'reviewing', 'resolved', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "site_daily_stats" (
	"day" date PRIMARY KEY NOT NULL,
	"member_visitors" integer DEFAULT 0 NOT NULL,
	"guest_visitors" integer DEFAULT 0 NOT NULL,
	"searches" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "artworks" ADD COLUMN "owner_hidden" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "artworks" ADD COLUMN "moderation" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "artworks" ADD COLUMN "moderation_reason" text;--> statement-breakpoint
ALTER TABLE "artworks" ADD COLUMN "moderated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gallery_daily_stats" ADD COLUMN "exits" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "gallery_daily_stats" ADD COLUMN "dwell_seconds" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "artwork_daily_stats" ADD CONSTRAINT "artwork_daily_stats_artwork_id_artworks_id_fk" FOREIGN KEY ("artwork_id") REFERENCES "public"."artworks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artwork_reports" ADD CONSTRAINT "artwork_reports_artwork_id_artworks_id_fk" FOREIGN KEY ("artwork_id") REFERENCES "public"."artworks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artwork_reports" ADD CONSTRAINT "artwork_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artwork_reports" ADD CONSTRAINT "artwork_reports_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_actions_created_idx" ON "admin_actions" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "admin_actions_target_idx" ON "admin_actions" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "analytics_events_dedupe_idx" ON "analytics_events" USING btree ("visitor","type","gallery_id","occurred_at");--> statement-breakpoint
CREATE INDEX "analytics_events_day_type_idx" ON "analytics_events" USING btree ("day","type");--> statement-breakpoint
CREATE INDEX "analytics_events_artwork_idx" ON "analytics_events" USING btree ("artwork_id","occurred_at");--> statement-breakpoint
CREATE INDEX "artwork_daily_stats_day_idx" ON "artwork_daily_stats" USING btree ("day");--> statement-breakpoint
CREATE INDEX "artwork_daily_stats_gallery_idx" ON "artwork_daily_stats" USING btree ("gallery_id","day");--> statement-breakpoint
CREATE INDEX "artwork_reports_status_idx" ON "artwork_reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "artwork_reports_artwork_idx" ON "artwork_reports" USING btree ("artwork_id");--> statement-breakpoint
CREATE UNIQUE INDEX "artwork_reports_open_unique" ON "artwork_reports" USING btree ("artwork_id","reporter_id") WHERE "artwork_reports"."status" in ('received', 'reviewing');--> statement-breakpoint
ALTER TABLE "artworks" ADD CONSTRAINT "artworks_moderation_check" CHECK ("artworks"."moderation" in ('none', 'hidden', 'removed'));--> statement-breakpoint
-- 관리자 조치 이력은 추가만 한다 (D-110): 고치거나 지우려는 문장을 DB 가 거절한다
CREATE FUNCTION "admin_actions_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'admin_actions 는 추가만 할 수 있습니다';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "admin_actions_no_update_delete" BEFORE UPDATE OR DELETE ON "admin_actions" FOR EACH ROW EXECUTE FUNCTION "admin_actions_append_only"();
