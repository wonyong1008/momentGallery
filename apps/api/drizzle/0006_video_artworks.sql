ALTER TABLE "analytics_events" DROP CONSTRAINT "analytics_events_type_check";--> statement-breakpoint
ALTER TABLE "artworks" ALTER COLUMN "image_path" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "artwork_daily_stats" ADD COLUMN "plays" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "artworks" ADD COLUMN "kind" text DEFAULT 'photo' NOT NULL;--> statement-breakpoint
ALTER TABLE "artworks" ADD COLUMN "video_id" text;--> statement-breakpoint
ALTER TABLE "analytics_events" ADD CONSTRAINT "analytics_events_type_check" CHECK ("analytics_events"."type" in ('gallery_impression', 'gallery_enter', 'gallery_exit', 'artwork_view', 'artwork_expand', 'video_play', 'gallery_search'));--> statement-breakpoint
ALTER TABLE "artworks" ADD CONSTRAINT "artworks_kind_check" CHECK (("artworks"."kind" = 'photo' and "artworks"."image_path" is not null and "artworks"."video_id" is null) or ("artworks"."kind" = 'youtube' and "artworks"."image_path" is null and "artworks"."video_id" is not null and "artworks"."video_id" ~ '^[A-Za-z0-9_-]{11}$'));