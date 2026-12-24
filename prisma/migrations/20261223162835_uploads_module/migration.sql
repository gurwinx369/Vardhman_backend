-- CreateEnum
CREATE TYPE "UploadFolder" AS ENUM ('products', 'schools', 'banners');

-- CreateTable
CREATE TABLE "uploaded_assets" (
    "id" UUID NOT NULL,
    "object_key" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "folder" "UploadFolder" NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "attached_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "uploaded_assets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uploaded_assets_object_key_key" ON "uploaded_assets"("object_key");

-- CreateIndex
CREATE INDEX "uploaded_assets_attached_at_created_at_idx" ON "uploaded_assets"("attached_at", "created_at");

-- AddForeignKey
ALTER TABLE "uploaded_assets" ADD CONSTRAINT "uploaded_assets_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
