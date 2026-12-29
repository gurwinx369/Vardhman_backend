-- Phase 1: Add unique staff/admin username and Bathinda serviceable pincodes allowlist

-- AlterTable: nullable unique username for staff/admin login
ALTER TABLE "users" ADD COLUMN "username" VARCHAR(32);
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
ALTER TABLE "users"
  ADD CONSTRAINT "users_username_format_chk"
  CHECK ("username" IS NULL OR "username" ~ '^[a-z0-9._-]{3,32}$');

-- CreateTable: server-enforced Bathinda delivery pincode allowlist
CREATE TABLE "serviceable_pincodes" (
    "pincode" VARCHAR(6) NOT NULL,
    "area" VARCHAR(120) NOT NULL,
    "city" VARCHAR(80) NOT NULL DEFAULT 'Bathinda',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "serviceable_pincodes_pkey" PRIMARY KEY ("pincode"),
    CONSTRAINT "serviceable_pincodes_format_chk" CHECK ("pincode" ~ '^[1-9][0-9]{5}$')
);

CREATE INDEX "serviceable_pincodes_active_city_idx" ON "serviceable_pincodes"("active", "city");
