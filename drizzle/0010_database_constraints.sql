-- contract-step: the two unique rules cannot be NOT VALID; scripts/check-constraints.sql lists any duplicate before
-- the deploy, and the guest table is small, so its index builds in a moment.
-- Cross-column rules the code already keeps, now enforced by the database too.
-- Production and staging already hold rows, so the CHECKs are added NOT VALID: they apply to every new and changed row
-- and cannot fail this deploy on an old one. But an old row that breaks a rule can no longer be updated at all, not
-- even in an unrelated column (a purge, an erase), so each rule here only asks what the app has always written; the
-- grant window allows an empty one for that reason. The two unique rules cannot be NOT VALID; a duplicate would be a
-- bug and stops the deploy safely. Run scripts/check-constraints.sql before the deploy and fix any row it lists; after
-- that, `ALTER TABLE <table> VALIDATE CONSTRAINT <name>` checks the old rows too (it does not block writes).
CREATE UNIQUE INDEX "guest_one_lead_per_check_in_uq" ON "guest" USING btree ("check_in_id") WHERE "guest"."is_lead" and "guest"."purged_at" is null;--> statement-breakpoint
ALTER TABLE "guest" ADD CONSTRAINT "guest_check_in_position_uq" UNIQUE("check_in_id","position");--> statement-breakpoint
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_window_check" CHECK ("access_grant"."ends_at" >= "access_grant"."starts_at") NOT VALID;--> statement-breakpoint
ALTER TABLE "check_in" ADD CONSTRAINT "check_in_completed_at_check" CHECK ("check_in"."status" <> 'completed' or "check_in"."completed_at" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "guest_link" ADD CONSTRAINT "guest_link_revoked_reason_check" CHECK (("guest_link"."revoked_at" is null) = ("guest_link"."revoke_reason" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "registration" ADD CONSTRAINT "registration_void_has_reason_check" CHECK ("registration"."status" <> 'void' or "registration"."void_reason" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "registration" ADD CONSTRAINT "registration_reported_has_batch_check" CHECK ("registration"."status" not in ('exported', 'submitted') or "registration"."batch_id" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "stay" ADD CONSTRAINT "stay_dates_check" CHECK ("stay"."arrival_on" <= "stay"."departure_on") NOT VALID;