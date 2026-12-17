-- contract-step: extend the existing guide block type list with arrival and door.
-- Older writers still use its original values. Avoid a table scan during the deploy.
ALTER TABLE "guide_block" DROP CONSTRAINT "guide_block_type_check";--> statement-breakpoint
ALTER TABLE "guide_block" ADD CONSTRAINT "guide_block_type_check" CHECK ("guide_block"."type" in ('text', 'photo', 'steps', 'video', 'checklist', 'info_card', 'link_button', 'arrival', 'door')) NOT VALID;
