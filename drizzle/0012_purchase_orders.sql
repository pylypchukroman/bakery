ALTER TABLE "stock_item" ADD CONSTRAINT "stock_item_id_organization_uq" UNIQUE("id","organization_id");--> statement-breakpoint
ALTER TABLE "supplier" ADD CONSTRAINT "supplier_id_organization_uq" UNIQUE("id","organization_id");--> statement-breakpoint
CREATE TABLE "purchase_order" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"supplier_id" text NOT NULL,
	"expected_delivery_date" date NOT NULL,
	"received_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_id_organization_uq" UNIQUE("id","organization_id")
);
--> statement-breakpoint
CREATE TABLE "purchase_order_line" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"purchase_order_id" text NOT NULL,
	"stock_item_id" text NOT NULL,
	"ordered_quantity" numeric(14, 4) NOT NULL,
	"received_quantity" numeric(14, 4),
	CONSTRAINT "purchase_order_line_ordered_positive" CHECK ("purchase_order_line"."ordered_quantity" > 0),
	CONSTRAINT "purchase_order_line_received_not_negative" CHECK ("purchase_order_line"."received_quantity" >= 0)
);
--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_supplier_fk" FOREIGN KEY ("supplier_id","organization_id") REFERENCES "public"."supplier"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_purchase_order_fk" FOREIGN KEY ("purchase_order_id","organization_id") REFERENCES "public"."purchase_order"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_stock_item_fk" FOREIGN KEY ("stock_item_id","organization_id") REFERENCES "public"."stock_item"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_order_organization_received_idx" ON "purchase_order" USING btree ("organization_id","received_date");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_line_order_item_uq" ON "purchase_order_line" USING btree ("purchase_order_id","stock_item_id");--> statement-breakpoint
CREATE INDEX "purchase_order_line_organization_item_idx" ON "purchase_order_line" USING btree ("organization_id","stock_item_id");