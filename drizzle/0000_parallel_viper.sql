CREATE TABLE "beds24_webhook_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"booking_id" integer,
	"room_id" integer,
	"status" text,
	"sub_status" text,
	"arrival" text,
	"departure" text,
	"modified_time" text,
	"channel" text,
	"num_adult" integer,
	"num_child" integer,
	"field_names" text[] NOT NULL
);
--> statement-breakpoint
CREATE INDEX "beds24_webhook_event_booking_idx" ON "beds24_webhook_event" USING btree ("booking_id","modified_time");