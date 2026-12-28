-- Session groups are gone (a domain phase names several sessions). Each session keeps the name of its group in front of its own.
UPDATE "timeline_groups" AS "session"
SET "name" = "session_group"."name" || ': ' || "session"."name"
FROM "timeline_groups" AS "session_group"
WHERE "session"."parent_id" = "session_group"."id" AND "session"."kind" = 'session' AND "session_group"."kind" = 'session-group';
--> statement-breakpoint
DELETE FROM "timeline_groups" WHERE "kind" = 'session-group';
--> statement-breakpoint
ALTER TABLE "timeline_groups" DROP CONSTRAINT "timeline_groups_parent_id_timeline_groups_id_fk";
--> statement-breakpoint
ALTER TABLE "timeline_groups" DROP COLUMN "parent_id";
