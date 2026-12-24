-- CreateEnum
CREATE TYPE "SchoolBoard" AS ENUM ('CBSE', 'ICSE', 'STATE', 'CAMBRIDGE', 'IB');

-- CreateTable
CREATE TABLE "schools" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "short_name" TEXT NOT NULL,
    "board" "SchoolBoard" NOT NULL,
    "affiliation_code" TEXT,
    "type" TEXT,
    "address" TEXT,
    "location" TEXT,
    "logo_url" TEXT,
    "uniform_colors" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "class_levels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "show_in_customer_app" BOOLEAN NOT NULL DEFAULT true,
    "delivery_days" INTEGER,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "schools_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_schools" (
    "user_id" UUID NOT NULL,
    "school_id" UUID NOT NULL,

    CONSTRAINT "user_schools_pkey" PRIMARY KEY ("user_id","school_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "schools_slug_key" ON "schools"("slug");

-- CreateIndex
CREATE INDEX "schools_show_in_customer_app_deleted_at_board_idx" ON "schools"("show_in_customer_app", "deleted_at", "board");

-- AddForeignKey
ALTER TABLE "user_schools" ADD CONSTRAINT "user_schools_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_schools" ADD CONSTRAINT "user_schools_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;
