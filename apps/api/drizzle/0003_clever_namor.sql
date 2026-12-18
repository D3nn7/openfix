CREATE TABLE "finding_assessments" (
	"finding_id" uuid PRIMARY KEY NOT NULL,
	"resource_id" uuid NOT NULL,
	"verdict" text NOT NULL,
	"reason" text NOT NULL,
	"plan" text,
	"source" text NOT NULL,
	"analysis_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "resource_analyses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"resource_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"trigger" text NOT NULL,
	"input_hash" text NOT NULL,
	"finding_count" integer DEFAULT 0 NOT NULL,
	"fixable" integer DEFAULT 0 NOT NULL,
	"blocked" integer DEFAULT 0 NOT NULL,
	"summary" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "resources" ADD COLUMN "analysis_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "finding_assessments" ADD CONSTRAINT "finding_assessments_finding_id_findings_id_fk" FOREIGN KEY ("finding_id") REFERENCES "public"."findings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding_assessments" ADD CONSTRAINT "finding_assessments_resource_id_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding_assessments" ADD CONSTRAINT "finding_assessments_analysis_id_resource_analyses_id_fk" FOREIGN KEY ("analysis_id") REFERENCES "public"."resource_analyses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_analyses" ADD CONSTRAINT "resource_analyses_resource_id_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "resource_analyses_resource_idx" ON "resource_analyses" USING btree ("resource_id","created_at");