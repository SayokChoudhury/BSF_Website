-- Additive migration: persist verified webhook event IDs (e.g. Resend/Svix svix-id)
-- to guarantee replay/duplicate protection and auditability without touching existing tables.

CREATE TABLE IF NOT EXISTS "webhook_events" (
    "id" UUID NOT NULL,
    "provider" VARCHAR(32) NOT NULL,
    "event_id" VARCHAR(200) NOT NULL,
    "event_type" VARCHAR(100) NOT NULL,
    "provider_message_id" VARCHAR(255),
    "event_timestamp" TIMESTAMPTZ,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "webhook_events_event_id_key" ON "webhook_events"("event_id");
CREATE INDEX IF NOT EXISTS "webhook_events_provider_message_id_idx" ON "webhook_events"("provider_message_id");
CREATE INDEX IF NOT EXISTS "webhook_events_received_at_idx" ON "webhook_events"("received_at" DESC);
