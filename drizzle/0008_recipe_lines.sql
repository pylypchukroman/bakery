CREATE TABLE "recipe_line" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"product_id" text,
	"dough_id" text,
	"component_stock_item_id" text,
	"component_dough_id" text,
	"quantity" numeric(14, 4) NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "recipe_line_owner_component_uq" UNIQUE NULLS NOT DISTINCT("product_id","dough_id","component_stock_item_id","component_dough_id"),
	CONSTRAINT "recipe_line_one_owner" CHECK (num_nonnulls("recipe_line"."product_id", "recipe_line"."dough_id") = 1),
	CONSTRAINT "recipe_line_one_component" CHECK (num_nonnulls("recipe_line"."component_stock_item_id", "recipe_line"."component_dough_id") = 1),
	CONSTRAINT "recipe_line_quantity_positive" CHECK ("recipe_line"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "recipe_line" ADD CONSTRAINT "recipe_line_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_line" ADD CONSTRAINT "recipe_line_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_line" ADD CONSTRAINT "recipe_line_dough_id_dough_id_fk" FOREIGN KEY ("dough_id") REFERENCES "public"."dough"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_line" ADD CONSTRAINT "recipe_line_component_stock_item_id_stock_item_id_fk" FOREIGN KEY ("component_stock_item_id") REFERENCES "public"."stock_item"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_line" ADD CONSTRAINT "recipe_line_component_dough_id_dough_id_fk" FOREIGN KEY ("component_dough_id") REFERENCES "public"."dough"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recipe_line_dough_idx" ON "recipe_line" USING btree ("dough_id");--> statement-breakpoint
CREATE INDEX "recipe_line_component_stock_item_idx" ON "recipe_line" USING btree ("component_stock_item_id");--> statement-breakpoint
CREATE INDEX "recipe_line_component_dough_idx" ON "recipe_line" USING btree ("component_dough_id");