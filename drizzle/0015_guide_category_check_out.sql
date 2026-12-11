-- contract-step: re-creates the guide category list with check_out added and none removed, so every existing row
-- passes and the old container writes only categories the new list keeps. NOT VALID, so the re-created CHECK does not
-- scan the table's rows.
ALTER TABLE "guide" DROP CONSTRAINT "guide_category_check";--> statement-breakpoint
ALTER TABLE "guide" ADD CONSTRAINT "guide_category_check" CHECK ("guide"."category" in ('building', 'entrance', 'area', 'apartment', 'check_out')) NOT VALID;
