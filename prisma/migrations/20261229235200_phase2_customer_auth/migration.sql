-- Phase 2: Customer Checkout Login (Google OAuth + Email Verification Tracking)
-- Purely additive, zero destructive changes.

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "google_sub" TEXT,
  ADD COLUMN IF NOT EXISTS "email_verified_at" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "users_google_sub_key" ON "users"("google_sub");
