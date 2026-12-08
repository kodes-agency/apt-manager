-- The audit log is append-only: UPDATE is refused, also for the app's own database user.
-- DELETE stays allowed, because the purge job removes rows older than two years.
CREATE FUNCTION "audit_log_refuse_update"() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'audit_log is append-only: UPDATE is not allowed'
		USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "audit_log_no_update"
	BEFORE UPDATE ON "audit_log"
	FOR EACH ROW EXECUTE FUNCTION "audit_log_refuse_update"();--> statement-breakpoint
-- The two apartments are fixed facts, so they are data. The ids are fixed UUID v7 style literals,
-- so every environment (and the tests) sees the same ids. The ЕСТИ place ids have the DIGIT 3
-- as their third character (Vrbo shows the letter З instead). Prices are set later in admin settings.
INSERT INTO "apartment" ("id", "code", "name", "beds24_room_id", "floor", "esti_place_uin", "esti_avg_night_price", "sort_order") VALUES
	('019b0000-0000-7000-8000-000000000a10', 'A10', 'A10', 761494, 3, 'СФ-3РФ-1Ц9-А0', NULL, 10),
	('019b0000-0000-7000-8000-000000000a11', 'A11', 'A11', 761495, 3, 'СФ-3РШ-1Ц9-А0', NULL, 20);
