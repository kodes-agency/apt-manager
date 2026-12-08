ALTER TABLE "stay" ALTER COLUMN "beds24_status" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "stay" ALTER COLUMN "beds24_modified_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "stay" ALTER COLUMN "last_synced_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "guest_link" ADD CONSTRAINT "guest_link_last_write_error_check" CHECK ("guest_link"."last_write_error" in ('network', 'unauthorized', 'rejected', 'rate_limited', 'unknown'));