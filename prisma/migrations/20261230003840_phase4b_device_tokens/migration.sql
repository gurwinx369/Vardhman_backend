-- Phase 4B: Device push tokens table for mobile (FCM Android/iOS) and web push
-- Purely additive, zero destructive changes.

DO $$ BEGIN
  CREATE TYPE "PushPlatform" AS ENUM ('android', 'ios', 'web');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "device_tokens" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token" TEXT NOT NULL UNIQUE,
  "platform" "PushPlatform" NOT NULL,
  "device_label" VARCHAR(80),
  "active" BOOLEAN NOT NULL DEFAULT true,
  "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT NOW(),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "device_tokens_user_id_active_idx" ON "device_tokens"("user_id", "active");
CREATE INDEX IF NOT EXISTS "device_tokens_platform_active_idx" ON "device_tokens"("platform", "active");
