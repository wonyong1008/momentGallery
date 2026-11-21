CREATE TABLE "recommend_daily_stats" (
	"day" date NOT NULL,
	"reason" text NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"enters" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "recommend_daily_stats_day_reason_pk" PRIMARY KEY("day","reason"),
	CONSTRAINT "recommend_daily_stats_reason_check" CHECK ("recommend_daily_stats"."reason" in ('featured', 'new', 'discover', 'curator', 'friends'))
);
