CREATE TYPE "public"."stock_item_kind" AS ENUM('ingredient', 'packaging');--> statement-breakpoint
CREATE TYPE "public"."stock_unit" AS ENUM('kg', 'l', 'each');--> statement-breakpoint
CREATE TABLE "stock_item" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"kind" "stock_item_kind" NOT NULL,
	"unit" "stock_unit" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stock_item" ADD CONSTRAINT "stock_item_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_item_organization_name_key_uq" ON "stock_item" USING btree ("organization_id","name_key");