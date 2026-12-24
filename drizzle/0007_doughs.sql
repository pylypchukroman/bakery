CREATE TABLE "dough" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"yield_kg" numeric(12, 3) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dough_yield_positive" CHECK ("dough"."yield_kg" > 0)
);
--> statement-breakpoint
ALTER TABLE "dough" ADD CONSTRAINT "dough_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dough_organization_name_key_uq" ON "dough" USING btree ("organization_id","name_key");