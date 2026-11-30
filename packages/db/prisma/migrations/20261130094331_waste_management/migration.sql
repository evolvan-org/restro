-- CreateEnum
CREATE TYPE "WasteEntryStatus" AS ENUM ('LOGGED', 'IN_BUFFER', 'NEEDS_REVIEW', 'ACKNOWLEDGED', 'DISPUTED');

-- CreateEnum
CREATE TYPE "WasteEscalation" AS ENUM ('SINGLE_ENTRY', 'DAILY_THRESHOLD');

-- CreateEnum
CREATE TYPE "WasteSubject" AS ENUM ('DISH', 'INGREDIENT');

-- AlterEnum
ALTER TYPE "NotificationEntity" ADD VALUE 'waste-entry';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'waste.needs-review';
ALTER TYPE "NotificationType" ADD VALUE 'waste.reviewed';

-- AlterEnum
ALTER TYPE "StockMovementKind" ADD VALUE 'SALE';

-- AlterTable
ALTER TABLE "kot_items" ADD COLUMN     "stock_deducted_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "recipe_items" ADD COLUMN     "waste_buffer_pct" DECIMAL(5,2);

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "waste_daily_threshold_pct" DECIMAL(5,2) NOT NULL DEFAULT 2,
ADD COLUMN     "waste_single_entry_limit" DECIMAL(12,2) NOT NULL DEFAULT 500;

-- AlterTable
ALTER TABLE "stock_items" ADD COLUMN     "recount_flagged_at" TIMESTAMPTZ(6),
ADD COLUMN     "waste_buffer_pct" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "stock_movements" ADD COLUMN     "buffer_quantity" DECIMAL(12,3),
ADD COLUMN     "kot_item_id" UUID,
ADD COLUMN     "waste_entry_id" UUID;

-- CreateTable
CREATE TABLE "waste_reasons" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "covered_by_buffer" BOOLEAN NOT NULL DEFAULT false,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "waste_reasons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "waste_entries" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "logged_by_id" UUID NOT NULL,
    "reason_id" UUID NOT NULL,
    "reason_name" VARCHAR(80) NOT NULL,
    "item_name" VARCHAR(255) NOT NULL,
    "subject" "WasteSubject" NOT NULL,
    "menu_item_id" UUID,
    "variant_id" UUID,
    "variant_name" VARCHAR(50),
    "stock_item_id" UUID,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unit" "Unit",
    "station" "KotDestination",
    "cost" DECIMAL(12,2) NOT NULL,
    "counted_cost" DECIMAL(12,2) NOT NULL,
    "status" "WasteEntryStatus" NOT NULL,
    "escalation" "WasteEscalation",
    "note" VARCHAR(500),
    "photo_mime_type" VARCHAR(20) NOT NULL,
    "local_day" DATE NOT NULL,
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "dispute_reason" VARCHAR(80),
    "review_note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "waste_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "waste_entry_lines" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "stock_item_id" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "cost" DECIMAL(12,2) NOT NULL,
    "covered_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "covered_cost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "batch_numbers" TEXT[],
    "stock_after" DECIMAL(12,3) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "waste_entry_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "waste_reasons_restaurant_id_idx" ON "waste_reasons"("restaurant_id");

-- CreateIndex
CREATE UNIQUE INDEX "waste_reasons_restaurant_id_name_key" ON "waste_reasons"("restaurant_id", "name");

-- CreateIndex
CREATE INDEX "waste_entries_restaurant_id_local_day_idx" ON "waste_entries"("restaurant_id", "local_day");

-- CreateIndex
CREATE INDEX "waste_entries_restaurant_id_status_created_at_idx" ON "waste_entries"("restaurant_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "waste_entries_restaurant_id_logged_by_id_created_at_idx" ON "waste_entries"("restaurant_id", "logged_by_id", "created_at");

-- CreateIndex
CREATE INDEX "waste_entries_reason_id_idx" ON "waste_entries"("reason_id");

-- CreateIndex
CREATE INDEX "waste_entries_menu_item_id_idx" ON "waste_entries"("menu_item_id");

-- CreateIndex
CREATE INDEX "waste_entries_variant_id_idx" ON "waste_entries"("variant_id");

-- CreateIndex
CREATE INDEX "waste_entries_stock_item_id_idx" ON "waste_entries"("stock_item_id");

-- CreateIndex
CREATE INDEX "waste_entries_logged_by_id_idx" ON "waste_entries"("logged_by_id");

-- CreateIndex
CREATE INDEX "waste_entries_reviewed_by_id_idx" ON "waste_entries"("reviewed_by_id");

-- CreateIndex
CREATE INDEX "waste_entry_lines_entry_id_idx" ON "waste_entry_lines"("entry_id");

-- CreateIndex
CREATE INDEX "waste_entry_lines_stock_item_id_idx" ON "waste_entry_lines"("stock_item_id");

-- CreateIndex
CREATE INDEX "stock_movements_restaurant_id_kind_created_at_idx" ON "stock_movements"("restaurant_id", "kind", "created_at");

-- CreateIndex
CREATE INDEX "stock_movements_waste_entry_id_idx" ON "stock_movements"("waste_entry_id");

-- CreateIndex
CREATE INDEX "stock_movements_kot_item_id_idx" ON "stock_movements"("kot_item_id");

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_waste_entry_id_fkey" FOREIGN KEY ("waste_entry_id") REFERENCES "waste_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_kot_item_id_fkey" FOREIGN KEY ("kot_item_id") REFERENCES "kot_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_reasons" ADD CONSTRAINT "waste_reasons_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_entries" ADD CONSTRAINT "waste_entries_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_entries" ADD CONSTRAINT "waste_entries_logged_by_id_fkey" FOREIGN KEY ("logged_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_entries" ADD CONSTRAINT "waste_entries_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_entries" ADD CONSTRAINT "waste_entries_reason_id_fkey" FOREIGN KEY ("reason_id") REFERENCES "waste_reasons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_entries" ADD CONSTRAINT "waste_entries_menu_item_id_fkey" FOREIGN KEY ("menu_item_id") REFERENCES "menu_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_entries" ADD CONSTRAINT "waste_entries_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "menu_item_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_entries" ADD CONSTRAINT "waste_entries_stock_item_id_fkey" FOREIGN KEY ("stock_item_id") REFERENCES "stock_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_entry_lines" ADD CONSTRAINT "waste_entry_lines_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "waste_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_entry_lines" ADD CONSTRAINT "waste_entry_lines_stock_item_id_fkey" FOREIGN KEY ("stock_item_id") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
