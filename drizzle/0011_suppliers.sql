CREATE TABLE "supplier" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"delivery_weekdays" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"deadline_days_before" integer DEFAULT 1 NOT NULL,
	"deadline_time" time DEFAULT '14:00' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_delivery_weekdays_valid" CHECK ("supplier"."delivery_weekdays" <@ array[1,2,3,4,5,6,7]),
	CONSTRAINT "supplier_deadline_days_before_not_negative" CHECK ("supplier"."deadline_days_before" >= 0)
);
--> statement-breakpoint
ALTER TABLE "supplier" ADD CONSTRAINT "supplier_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_organization_name_key_uq" ON "supplier" USING btree ("organization_id","name_key");