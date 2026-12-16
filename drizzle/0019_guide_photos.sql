-- contract-step: re-create the block type list with photo added and no old value removed.
-- The old container can keep writing every type during the rollout.
ALTER TABLE "guide_block" DROP CONSTRAINT "guide_block_type_check";--> statement-breakpoint
ALTER TABLE "guide_block" ADD CONSTRAINT "guide_block_type_check" CHECK ("guide_block"."type" in ('text', 'photo', 'steps', 'video', 'checklist', 'info_card', 'link_button')) NOT VALID;
