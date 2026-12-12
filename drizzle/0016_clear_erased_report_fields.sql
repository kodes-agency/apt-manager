-- A server from before encrypted notes only clears plaintext on erasure.
-- Keep both formats empty even during a rolling deploy or a rollback.
CREATE FUNCTION "clear_erased_report_fields"() RETURNS trigger AS $$
BEGIN
  NEW.message := NULL;
  NEW.owner_note := NULL;
  NEW.message_enc := NULL;
  NEW.owner_note_enc := NULL;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "problem_report_clear_erased"
BEFORE INSERT OR UPDATE ON "problem_report"
FOR EACH ROW WHEN (NEW.purged_at IS NOT NULL)
EXECUTE FUNCTION "clear_erased_report_fields"();
--> statement-breakpoint
UPDATE "problem_report" SET "message" = NULL, "owner_note" = NULL,
  "message_enc" = NULL, "owner_note_enc" = NULL
WHERE "purged_at" IS NOT NULL AND
  num_nonnulls("message", "owner_note", "message_enc", "owner_note_enc") > 0;
