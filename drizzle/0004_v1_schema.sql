CREATE TABLE "integration_state" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb,
	"value_enc" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "access_grant" (
	"id" text PRIMARY KEY NOT NULL,
	"stay_id" text NOT NULL,
	"access_point_id" text NOT NULL,
	"apartment_id" text NOT NULL,
	"replaces_grant_id" text,
	"provider_key_name" text NOT NULL,
	"pin_enc" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"revoke_held" boolean DEFAULT false NOT NULL,
	"provider_key_id" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"delete_attempts" integer DEFAULT 0 NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_error" text,
	"confirmed_at" timestamp with time zone,
	"first_shown_at" timestamp with time zone,
	"chat_sent_at" timestamp with time zone,
	"revoke_reason" text,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_grant_provider_key_name_unique" UNIQUE("provider_key_name"),
	CONSTRAINT "access_grant_status_check" CHECK ("access_grant"."status" in ('planned', 'creating', 'confirmed', 'expired', 'failed', 'revoking', 'revoked', 'revoke_unverified', 'cancelled')),
	CONSTRAINT "access_grant_revoke_reason_check" CHECK ("access_grant"."revoke_reason" in ('cancelled', 'dates_changed', 'room_changed', 'no_show', 'new_code', 'owner'))
);
--> statement-breakpoint
CREATE TABLE "access_point" (
	"id" text PRIMARY KEY NOT NULL,
	"apartment_id" text,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"method" text NOT NULL,
	"provider" text,
	"provider_device_id" text,
	"static_code_enc" text,
	"instructions" jsonb,
	"guide_id" text,
	"role" text DEFAULT 'primary' NOT NULL,
	"show_from" text DEFAULT 'after_check_in' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_point_kind_check" CHECK ("access_point"."kind" in ('apartment_door', 'building_entrance', 'lockbox', 'other')),
	CONSTRAINT "access_point_method_check" CHECK ("access_point"."method" in ('provider_code', 'static_code', 'instructions')),
	CONSTRAINT "access_point_provider_check" CHECK ("access_point"."provider" in ('switchbot')),
	CONSTRAINT "access_point_role_check" CHECK ("access_point"."role" in ('primary', 'fallback')),
	CONSTRAINT "access_point_show_from_check" CHECK ("access_point"."show_from" in ('always', 'after_check_in', 'arrival_day'))
);
--> statement-breakpoint
CREATE TABLE "alert" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"severity" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"subject_type" text,
	"subject_id" text,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"telegram_sent_at" timestamp with time zone,
	"email_sent_at" timestamp with time zone,
	"delivery_error" text,
	"resolved_at" timestamp with time zone,
	"last_sent_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"repeats" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_kind_check" CHECK ("alert"."kind" in ('link_not_written', 'link_not_opened', 'checkin_missing', 'checkin_missing_arrival_day', 'code_unconfirmed', 'code_failed', 'code_not_working', 'code_changed', 'held_code', 'revoke_unverified', 'near_stay_changed', 'stay_unassigned', 'problem_report', 'device_offline', 'battery_low', 'keypad_nearly_full', 'switchbot_calls_high', 'sync_failing', 'job_stale', 'esti_reminder', 'lockbox_code_change', 'unknown_room', 'times_not_set', 'window_invalid', 'pin_unavailable', 'device_missing')),
	CONSTRAINT "alert_subject_type_check" CHECK ("alert"."subject_type" in ('stay', 'problem_report', 'apartment', 'integration', 'job', 'room')),
	CONSTRAINT "alert_severity_check" CHECK ("alert"."severity" in ('urgent', 'normal')),
	CONSTRAINT "alert_repeats_check" CHECK ("alert"."repeats" in (0, 1, 2))
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"subject_type" text,
	"subject_id" text,
	"details" jsonb,
	CONSTRAINT "audit_log_actor_check" CHECK ("audit_log"."actor" in ('owner', 'guest', 'system'))
);
--> statement-breakpoint
CREATE TABLE "check_in" (
	"id" text PRIMARY KEY NOT NULL,
	"stay_id" text NOT NULL,
	"status" text DEFAULT 'not_started' NOT NULL,
	"house_rules_version" integer,
	"house_rules_accepted_at" timestamp with time zone,
	"privacy_confirmed_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"completed_by" text,
	"released_at" timestamp with time zone,
	"released_note" text,
	"locale" text,
	"guests_scanned" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "check_in_stay_id_unique" UNIQUE("stay_id"),
	CONSTRAINT "check_in_locale_check" CHECK ("check_in"."locale" in ('en', 'bg')),
	CONSTRAINT "check_in_status_check" CHECK ("check_in"."status" in ('not_started', 'completed', 'released')),
	CONSTRAINT "check_in_completed_by_check" CHECK ("check_in"."completed_by" in ('guest', 'owner'))
);
--> statement-breakpoint
CREATE TABLE "guest" (
	"id" text PRIMARY KEY NOT NULL,
	"stay_id" text NOT NULL,
	"check_in_id" text NOT NULL,
	"position" integer NOT NULL,
	"is_lead" boolean DEFAULT false NOT NULL,
	"is_minor" boolean DEFAULT false NOT NULL,
	"citizenship_group" text,
	"entry_method" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"arrival_on" date,
	"departure_on" date,
	"identity_enc" text,
	"purged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_citizenship_group_check" CHECK ("guest"."citizenship_group" in ('bg', 'eea_ch', 'oecd', 'other')),
	CONSTRAINT "guest_entry_method_check" CHECK ("guest"."entry_method" in ('typed', 'scanned', 'owner')),
	CONSTRAINT "guest_status_check" CHECK ("guest"."status" in ('draft', 'confirmed'))
);
--> statement-breakpoint
CREATE TABLE "guest_link" (
	"id" text PRIMARY KEY NOT NULL,
	"stay_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"url_enc" text,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	"revoke_held" boolean DEFAULT false NOT NULL,
	"written_at" timestamp with time zone,
	"write_attempts" integer DEFAULT 0 NOT NULL,
	"last_write_error" text,
	"first_opened_at" timestamp with time zone,
	"last_opened_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_link_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "guest_link_revoke_reason_check" CHECK ("guest_link"."revoke_reason" in ('rotated', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "guide" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" jsonb NOT NULL,
	"category" text NOT NULL,
	"apartment_id" text,
	"visibility" text DEFAULT 'after_check_in' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guide_slug_unique" UNIQUE("slug"),
	CONSTRAINT "guide_category_check" CHECK ("guide"."category" in ('building', 'entrance', 'area', 'apartment')),
	CONSTRAINT "guide_visibility_check" CHECK ("guide"."visibility" in ('before_check_in', 'after_check_in')),
	CONSTRAINT "guide_status_check" CHECK ("guide"."status" in ('draft', 'published'))
);
--> statement-breakpoint
CREATE TABLE "guide_block" (
	"id" text PRIMARY KEY NOT NULL,
	"guide_id" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"type" text NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guide_block_type_check" CHECK ("guide_block"."type" in ('text', 'steps', 'video', 'checklist', 'info_card', 'link_button'))
);
--> statement-breakpoint
CREATE TABLE "media" (
	"id" text PRIMARY KEY NOT NULL,
	"object_key" text NOT NULL,
	"kind" text NOT NULL,
	"purpose" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" bigint NOT NULL,
	"width" integer,
	"height" integer,
	"poster_media_id" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_object_key_unique" UNIQUE("object_key"),
	CONSTRAINT "media_kind_check" CHECK ("media"."kind" in ('image', 'video')),
	CONSTRAINT "media_purpose_check" CHECK ("media"."purpose" in ('guide', 'problem_report'))
);
--> statement-breakpoint
CREATE TABLE "problem_report" (
	"id" text PRIMARY KEY NOT NULL,
	"stay_id" text NOT NULL,
	"apartment_id" text,
	"client_id" text NOT NULL,
	"category" text NOT NULL,
	"message" text,
	"media_id" text,
	"status" text DEFAULT 'open' NOT NULL,
	"resolved_at" timestamp with time zone,
	"owner_note" text,
	"purged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "problem_report_client_id_unique" UNIQUE("client_id"),
	CONSTRAINT "problem_report_category_check" CHECK ("problem_report"."category" in ('door_access', 'heating_cooling', 'water', 'electricity', 'wifi', 'appliance', 'cleanliness', 'other')),
	CONSTRAINT "problem_report_status_check" CHECK ("problem_report"."status" in ('open', 'resolved'))
);
--> statement-breakpoint
CREATE TABLE "registration" (
	"id" text PRIMARY KEY NOT NULL,
	"stay_id" text NOT NULL,
	"guest_id" text NOT NULL,
	"apartment_id" text NOT NULL,
	"place_uin" text NOT NULL,
	"register_uin" text NOT NULL,
	"esti_registration_id" text,
	"action" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"batch_id" text,
	"row_hash" text,
	"exported_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"void_reason" text,
	"arrival_on" date,
	"departure_on" date,
	"check_in_at" timestamp with time zone,
	"check_out_at" timestamp with time zone,
	"room" text,
	"avg_night_price" numeric(10, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "registration_action_check" CHECK ("registration"."action" in ('NEW', 'UPD', 'DEL')),
	CONSTRAINT "registration_status_check" CHECK ("registration"."status" in ('pending', 'exported', 'submitted', 'done_in_portal', 'void')),
	CONSTRAINT "registration_void_reason_check" CHECK ("registration"."void_reason" in ('values_changed', 'no_longer_needed', 'cancellation_undone'))
);
--> statement-breakpoint
CREATE TABLE "registration_batch" (
	"id" text PRIMARY KEY NOT NULL,
	"apartment_id" text NOT NULL,
	"place_uin" text NOT NULL,
	"channel" text DEFAULT 'esti_csv' NOT NULL,
	"row_count" integer NOT NULL,
	"exported_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"discarded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "registration_batch_channel_check" CHECK ("registration_batch"."channel" in ('esti_csv'))
);
--> statement-breakpoint
CREATE TABLE "setting" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apartment" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"beds24_room_id" integer NOT NULL,
	"floor" integer,
	"esti_place_uin" text,
	"esti_avg_night_price" numeric(10, 2),
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "apartment_code_unique" UNIQUE("code"),
	CONSTRAINT "apartment_beds24_room_id_unique" UNIQUE("beds24_room_id"),
	CONSTRAINT "apartment_esti_avg_night_price_check" CHECK ("apartment"."esti_avg_night_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "beds24_event" (
	"id" text PRIMARY KEY NOT NULL,
	"booking_id" integer NOT NULL,
	"modified_at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" text NOT NULL,
	"note" text,
	CONSTRAINT "beds24_event_source_check" CHECK ("beds24_event"."source" in ('webhook', 'pull')),
	CONSTRAINT "beds24_event_outcome_check" CHECK ("beds24_event"."outcome" in ('applied', 'stale', 'ignored'))
);
--> statement-breakpoint
CREATE TABLE "stay" (
	"id" text PRIMARY KEY NOT NULL,
	"beds24_booking_id" integer NOT NULL,
	"beds24_master_id" integer,
	"beds24_room_id" integer NOT NULL,
	"apartment_id" text,
	"status" text NOT NULL,
	"beds24_status" text,
	"beds24_sub_status" text,
	"channel" text DEFAULT 'other' NOT NULL,
	"ota_reference" text,
	"arrival_on" date NOT NULL,
	"departure_on" date NOT NULL,
	"check_in_at" timestamp with time zone,
	"check_out_at" timestamp with time zone,
	"times_overridden" boolean DEFAULT false NOT NULL,
	"num_adult" integer DEFAULT 1 NOT NULL,
	"num_child" integer DEFAULT 0 NOT NULL,
	"lead_name_enc" text,
	"esti_price_override" numeric(10, 2),
	"no_show_at" timestamp with time zone,
	"no_show_by" text,
	"left_early_on" date,
	"fallback_shown_at" timestamp with time zone,
	"beds24_modified_at" timestamp with time zone,
	"beds24_link_item_id" integer,
	"cancelled_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"purged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stay_beds24_booking_id_unique" UNIQUE("beds24_booking_id"),
	CONSTRAINT "stay_status_check" CHECK ("stay"."status" in ('pending', 'confirmed', 'cancelled')),
	CONSTRAINT "stay_beds24_status_check" CHECK ("stay"."beds24_status" in ('confirmed', 'new', 'request', 'inquiry', 'black', 'cancelled')),
	CONSTRAINT "stay_no_show_by_check" CHECK ("stay"."no_show_by" in ('beds24', 'owner')),
	CONSTRAINT "stay_channel_check" CHECK ("stay"."channel" in ('airbnb', 'booking', 'vrbo', 'direct', 'other')),
	CONSTRAINT "stay_guest_counts_check" CHECK ("stay"."num_adult" >= 0 and "stay"."num_child" >= 0)
);
--> statement-breakpoint
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_stay_id_stay_id_fk" FOREIGN KEY ("stay_id") REFERENCES "public"."stay"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_access_point_id_access_point_id_fk" FOREIGN KEY ("access_point_id") REFERENCES "public"."access_point"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_apartment_id_apartment_id_fk" FOREIGN KEY ("apartment_id") REFERENCES "public"."apartment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_replaces_grant_id_access_grant_id_fk" FOREIGN KEY ("replaces_grant_id") REFERENCES "public"."access_grant"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_point" ADD CONSTRAINT "access_point_apartment_id_apartment_id_fk" FOREIGN KEY ("apartment_id") REFERENCES "public"."apartment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_point" ADD CONSTRAINT "access_point_guide_id_guide_id_fk" FOREIGN KEY ("guide_id") REFERENCES "public"."guide"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_in" ADD CONSTRAINT "check_in_stay_id_stay_id_fk" FOREIGN KEY ("stay_id") REFERENCES "public"."stay"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest" ADD CONSTRAINT "guest_stay_id_stay_id_fk" FOREIGN KEY ("stay_id") REFERENCES "public"."stay"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest" ADD CONSTRAINT "guest_check_in_id_check_in_id_fk" FOREIGN KEY ("check_in_id") REFERENCES "public"."check_in"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_link" ADD CONSTRAINT "guest_link_stay_id_stay_id_fk" FOREIGN KEY ("stay_id") REFERENCES "public"."stay"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guide" ADD CONSTRAINT "guide_apartment_id_apartment_id_fk" FOREIGN KEY ("apartment_id") REFERENCES "public"."apartment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guide_block" ADD CONSTRAINT "guide_block_guide_id_guide_id_fk" FOREIGN KEY ("guide_id") REFERENCES "public"."guide"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_poster_media_id_media_id_fk" FOREIGN KEY ("poster_media_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problem_report" ADD CONSTRAINT "problem_report_stay_id_stay_id_fk" FOREIGN KEY ("stay_id") REFERENCES "public"."stay"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problem_report" ADD CONSTRAINT "problem_report_apartment_id_apartment_id_fk" FOREIGN KEY ("apartment_id") REFERENCES "public"."apartment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problem_report" ADD CONSTRAINT "problem_report_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registration" ADD CONSTRAINT "registration_stay_id_stay_id_fk" FOREIGN KEY ("stay_id") REFERENCES "public"."stay"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registration" ADD CONSTRAINT "registration_guest_id_guest_id_fk" FOREIGN KEY ("guest_id") REFERENCES "public"."guest"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registration" ADD CONSTRAINT "registration_apartment_id_apartment_id_fk" FOREIGN KEY ("apartment_id") REFERENCES "public"."apartment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registration" ADD CONSTRAINT "registration_batch_id_registration_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."registration_batch"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registration_batch" ADD CONSTRAINT "registration_batch_apartment_id_apartment_id_fk" FOREIGN KEY ("apartment_id") REFERENCES "public"."apartment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stay" ADD CONSTRAINT "stay_apartment_id_apartment_id_fk" FOREIGN KEY ("apartment_id") REFERENCES "public"."apartment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "access_grant_one_live_per_stay_point_uq" ON "access_grant" USING btree ("stay_id","access_point_id") WHERE "access_grant"."status" in ('planned', 'creating', 'confirmed') and "access_grant"."revoke_held" = false;--> statement-breakpoint
CREATE INDEX "access_grant_status_idx" ON "access_grant" USING btree ("status");--> statement-breakpoint
CREATE INDEX "access_grant_stay_id_idx" ON "access_grant" USING btree ("stay_id");--> statement-breakpoint
CREATE INDEX "access_grant_access_point_id_idx" ON "access_grant" USING btree ("access_point_id");--> statement-breakpoint
CREATE INDEX "access_point_apartment_id_idx" ON "access_point" USING btree ("apartment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "alert_one_open_per_dedupe_key_uq" ON "alert" USING btree ("dedupe_key") WHERE "alert"."resolved_at" is null;--> statement-breakpoint
CREATE INDEX "alert_resolved_at_idx" ON "alert" USING btree ("resolved_at");--> statement-breakpoint
CREATE INDEX "audit_log_at_idx" ON "audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "guest_stay_id_idx" ON "guest" USING btree ("stay_id");--> statement-breakpoint
CREATE INDEX "guest_check_in_id_idx" ON "guest" USING btree ("check_in_id");--> statement-breakpoint
CREATE UNIQUE INDEX "guest_link_one_active_per_stay_uq" ON "guest_link" USING btree ("stay_id") WHERE "guest_link"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "guest_link_stay_id_idx" ON "guest_link" USING btree ("stay_id");--> statement-breakpoint
CREATE INDEX "guest_link_expires_at_idx" ON "guest_link" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "guide_apartment_id_idx" ON "guide" USING btree ("apartment_id");--> statement-breakpoint
CREATE INDEX "guide_block_guide_sort_idx" ON "guide_block" USING btree ("guide_id","sort_order");--> statement-breakpoint
CREATE INDEX "problem_report_stay_id_idx" ON "problem_report" USING btree ("stay_id");--> statement-breakpoint
CREATE INDEX "problem_report_status_idx" ON "problem_report" USING btree ("status");--> statement-breakpoint
CREATE INDEX "registration_status_idx" ON "registration" USING btree ("status");--> statement-breakpoint
CREATE INDEX "registration_stay_id_idx" ON "registration" USING btree ("stay_id");--> statement-breakpoint
CREATE INDEX "registration_guest_id_idx" ON "registration" USING btree ("guest_id");--> statement-breakpoint
CREATE INDEX "registration_batch_id_idx" ON "registration" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "registration_batch_apartment_id_idx" ON "registration_batch" USING btree ("apartment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "beds24_event_booking_modified_uq" ON "beds24_event" USING btree ("booking_id","modified_at");--> statement-breakpoint
CREATE INDEX "beds24_event_received_at_idx" ON "beds24_event" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "stay_arrival_on_idx" ON "stay" USING btree ("arrival_on");--> statement-breakpoint
CREATE INDEX "stay_apartment_id_idx" ON "stay" USING btree ("apartment_id");