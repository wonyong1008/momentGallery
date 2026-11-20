CREATE TABLE "gallery_daily_stats" (
	"gallery_id" text NOT NULL,
	"day" date NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"visits" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "gallery_daily_stats_gallery_id_day_pk" PRIMARY KEY("gallery_id","day")
);
--> statement-breakpoint
CREATE TABLE "street_assignments" (
	"id" text PRIMARY KEY NOT NULL,
	"category" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"plan" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "galleries" DROP CONSTRAINT "galleries_visibility_check";--> statement-breakpoint
ALTER TABLE "galleries" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gallery_daily_stats" ADD CONSTRAINT "gallery_daily_stats_gallery_id_galleries_id_fk" FOREIGN KEY ("gallery_id") REFERENCES "public"."galleries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gallery_daily_stats_day_idx" ON "gallery_daily_stats" USING btree ("day");--> statement-breakpoint
CREATE INDEX "galleries_visibility_published_idx" ON "galleries" USING btree ("visibility","published_at","id");--> statement-breakpoint
ALTER TABLE "galleries" ADD CONSTRAINT "galleries_visibility_check" CHECK ("galleries"."visibility" in ('public', 'unlisted', 'private'));--> statement-breakpoint
-- 기존 데이터: 이미 전체 공개인 전시관은 만든 시각을 처음 공개한 시각으로 둔다 (공개·비공개 값은 그대로)
UPDATE "galleries" SET "published_at" = "created_at" WHERE "visibility" = 'public' AND "published_at" IS NULL;
