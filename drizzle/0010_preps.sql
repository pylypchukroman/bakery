-- Doughs become Preps: rename the table, its columns and every constraint and index
-- that names them, then add the Prep type and yield unit. Existing rows become
-- type 'dough' yielding in 'kg'; no data is changed.
ALTER TABLE "dough" RENAME TO "prep";--> statement-breakpoint
ALTER TABLE "prep" RENAME COLUMN "yield_kg" TO "yield_quantity";--> statement-breakpoint
ALTER TABLE "prep" RENAME CONSTRAINT "dough_pkey" TO "prep_pkey";--> statement-breakpoint
ALTER TABLE "prep" RENAME CONSTRAINT "dough_yield_positive" TO "prep_yield_positive";--> statement-breakpoint
ALTER TABLE "prep" RENAME CONSTRAINT "dough_organization_id_organization_id_fk" TO "prep_organization_id_organization_id_fk";--> statement-breakpoint
ALTER INDEX "dough_organization_name_key_uq" RENAME TO "prep_organization_name_key_uq";--> statement-breakpoint
ALTER TABLE "recipe_line" RENAME COLUMN "dough_id" TO "prep_id";--> statement-breakpoint
ALTER TABLE "recipe_line" RENAME COLUMN "component_dough_id" TO "component_prep_id";--> statement-breakpoint
ALTER TABLE "recipe_line" RENAME CONSTRAINT "recipe_line_dough_id_dough_id_fk" TO "recipe_line_prep_id_prep_id_fk";--> statement-breakpoint
ALTER TABLE "recipe_line" RENAME CONSTRAINT "recipe_line_component_dough_id_dough_id_fk" TO "recipe_line_component_prep_id_prep_id_fk";--> statement-breakpoint
ALTER INDEX "recipe_line_dough_idx" RENAME TO "recipe_line_prep_idx";--> statement-breakpoint
ALTER INDEX "recipe_line_component_dough_idx" RENAME TO "recipe_line_component_prep_idx";--> statement-breakpoint
CREATE TYPE "public"."prep_type" AS ENUM('dough', 'pastry', 'cream', 'sauce', 'filling', 'glaze', 'other');--> statement-breakpoint
ALTER TABLE "prep" ADD COLUMN "type" "prep_type" DEFAULT 'dough' NOT NULL;--> statement-breakpoint
ALTER TABLE "prep" ADD COLUMN "yield_unit" "stock_unit" DEFAULT 'kg' NOT NULL;
