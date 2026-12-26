ALTER TABLE "stock_item" ADD COLUMN "preferred_supplier_id" text;--> statement-breakpoint
ALTER TABLE "stock_item" ADD COLUMN "pack_size" numeric(14, 4);--> statement-breakpoint
ALTER TABLE "stock_item" ADD COLUMN "safety_stock" numeric(14, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_item" ADD CONSTRAINT "stock_item_preferred_supplier_id_supplier_id_fk" FOREIGN KEY ("preferred_supplier_id") REFERENCES "public"."supplier"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_item" ADD CONSTRAINT "stock_item_pack_size_positive" CHECK ("stock_item"."pack_size" > 0);--> statement-breakpoint
ALTER TABLE "stock_item" ADD CONSTRAINT "stock_item_safety_stock_not_negative" CHECK ("stock_item"."safety_stock" >= 0);