-- Phase 3B: Add accept/reject delivery metadata fields on orders and shop contact phone on settings
-- Purely additive, zero destructive changes.

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "delivery_date_time" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "admin_contact_phone" VARCHAR(20),
  ADD COLUMN IF NOT EXISTS "accepted_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "accepted_by_id" UUID,
  ADD COLUMN IF NOT EXISTS "rejected_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "rejected_by_id" UUID;

ALTER TABLE "settings"
  ADD COLUMN IF NOT EXISTS "shop_contact_phone" VARCHAR(20);
