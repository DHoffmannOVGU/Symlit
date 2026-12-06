CREATE TABLE "timeline_groups" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"color" text,
	"parent_id" integer,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "timeline_steps" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"view_id" integer,
	"view_name" text,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"subject_id" text,
	"count" integer DEFAULT 1 NOT NULL,
	"ops" jsonb NOT NULL,
	"session_id" integer NOT NULL,
	"domain_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "timeline_groups" ADD CONSTRAINT "timeline_groups_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_groups" ADD CONSTRAINT "timeline_groups_parent_id_timeline_groups_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."timeline_groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_steps" ADD CONSTRAINT "timeline_steps_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_steps" ADD CONSTRAINT "timeline_steps_session_id_timeline_groups_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."timeline_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_steps" ADD CONSTRAINT "timeline_steps_domain_id_timeline_groups_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."timeline_groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "timeline_groups_project_id_idx" ON "timeline_groups" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "timeline_steps_project_id_idx" ON "timeline_steps" USING btree ("project_id","id");