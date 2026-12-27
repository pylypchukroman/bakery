CREATE TYPE "public"."stage_type" AS ENUM('mix', 'laminate', 'shape', 'proof', 'bake', 'finish', 'other');--> statement-breakpoint
CREATE TABLE "stage" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"product_id" text,
	"prep_id" text,
	"type" "stage_type" NOT NULL,
	"days_before" integer NOT NULL,
	"shift_id" text NOT NULL,
	"note" text,
	"position" integer NOT NULL,
	CONSTRAINT "stage_one_owner" CHECK (num_nonnulls("stage"."product_id", "stage"."prep_id") = 1),
	CONSTRAINT "stage_days_before_range" CHECK ("stage"."days_before" between 0 and 14)
);
--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "production_buffer_percent" numeric(4, 1) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "pieces_per_tray" integer;--> statement-breakpoint
ALTER TABLE "prep" ADD CONSTRAINT "prep_id_organization_uq" UNIQUE("id","organization_id");--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_id_organization_uq" UNIQUE("id","organization_id");--> statement-breakpoint
ALTER TABLE "stage" ADD CONSTRAINT "stage_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage" ADD CONSTRAINT "stage_product_fk" FOREIGN KEY ("product_id","organization_id") REFERENCES "public"."product"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage" ADD CONSTRAINT "stage_prep_fk" FOREIGN KEY ("prep_id","organization_id") REFERENCES "public"."prep"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage" ADD CONSTRAINT "stage_shift_fk" FOREIGN KEY ("shift_id","organization_id") REFERENCES "public"."shift"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stage_product_idx" ON "stage" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "stage_prep_idx" ON "stage" USING btree ("prep_id");--> statement-breakpoint
CREATE INDEX "stage_shift_idx" ON "stage" USING btree ("shift_id");--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_production_buffer_range" CHECK ("product"."production_buffer_percent" between 0 and 100);--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_pieces_per_tray_positive" CHECK ("product"."pieces_per_tray" > 0);