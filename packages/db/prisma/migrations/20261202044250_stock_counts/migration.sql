-- CreateEnum
CREATE TYPE "StockCountStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "stock_items" ADD COLUMN     "loss_tolerance_pct" DECIMAL(5,2),
ADD COLUMN     "spot_count_until" DATE,
ADD COLUMN     "storage_area" VARCHAR(60);

-- CreateTable
CREATE TABLE "stock_counts" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "StockCountStatus" NOT NULL DEFAULT 'DRAFT',
    "blind" BOOLEAN NOT NULL DEFAULT true,
    "stock_item_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "note" VARCHAR(500) NOT NULL DEFAULT '',
    "started_by_user_id" UUID NOT NULL,
    "submitted_by_user_id" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "applied_by_user_id" UUID,
    "applied_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_counts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_count_lines" (
    "id" UUID NOT NULL,
    "count_id" UUID NOT NULL,
    "stock_item_id" UUID NOT NULL,
    "counted_quantity" DECIMAL(12,3) NOT NULL,
    "entered_quantity" DECIMAL(12,3) NOT NULL,
    "entered_unit" "Unit" NOT NULL,
    "counted_by_user_id" UUID NOT NULL,
    "counted_at" TIMESTAMPTZ(6) NOT NULL,
    "system_quantity" DECIMAL(12,3),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_count_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_counts_restaurant_id_status_idx" ON "stock_counts"("restaurant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_counts_restaurant_id_number_key" ON "stock_counts"("restaurant_id", "number");

-- CreateIndex
CREATE INDEX "stock_count_lines_stock_item_id_counted_at_idx" ON "stock_count_lines"("stock_item_id", "counted_at");

-- CreateIndex
CREATE INDEX "stock_count_lines_counted_by_user_id_idx" ON "stock_count_lines"("counted_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_count_lines_count_id_stock_item_id_key" ON "stock_count_lines"("count_id", "stock_item_id");

-- AddForeignKey
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_started_by_user_id_fkey" FOREIGN KEY ("started_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_submitted_by_user_id_fkey" FOREIGN KEY ("submitted_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_applied_by_user_id_fkey" FOREIGN KEY ("applied_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_count_id_fkey" FOREIGN KEY ("count_id") REFERENCES "stock_counts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_stock_item_id_fkey" FOREIGN KEY ("stock_item_id") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_counted_by_user_id_fkey" FOREIGN KEY ("counted_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written: one open (DRAFT) count per restaurant, sane quantities and override bounds.
CREATE UNIQUE INDEX "stock_counts_one_draft_per_restaurant"
  ON "stock_counts"("restaurant_id") WHERE "status" = 'DRAFT';

ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_quantities_non_negative"
  CHECK ("counted_quantity" >= 0 AND "entered_quantity" >= 0);

ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_loss_tolerance_pct_range"
  CHECK ("loss_tolerance_pct" IS NULL OR "loss_tolerance_pct" BETWEEN 0 AND 100);
