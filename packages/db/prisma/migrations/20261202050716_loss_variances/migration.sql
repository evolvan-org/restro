-- CreateEnum
CREATE TYPE "LossAnalysisStatus" AS ENUM ('CALCULATED', 'ANALYSING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "LossVarianceStatus" AS ENUM ('OK', 'WATCH', 'CRITICAL', 'CHECK', 'NEEDS_COST', 'FIRST_COUNT');

-- CreateTable
CREATE TABLE "loss_analyses" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "count_id" UUID NOT NULL,
    "status" "LossAnalysisStatus" NOT NULL DEFAULT 'CALCULATED',
    "counted_items" INTEGER NOT NULL,
    "active_items" INTEGER NOT NULL,
    "total_loss" DECIMAL(14,2) NOT NULL,
    "computed_at" TIMESTAMPTZ(6) NOT NULL,
    "source_stats" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "loss_analyses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loss_variances" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "stock_item_id" UUID NOT NULL,
    "line_id" UUID NOT NULL,
    "previous_line_id" UUID,
    "window_start" TIMESTAMPTZ(6),
    "window_end" TIMESTAMPTZ(6) NOT NULL,
    "opening" DECIMAL(12,3),
    "received" DECIMAL(12,3) NOT NULL,
    "waste" DECIMAL(12,3) NOT NULL,
    "closing" DECIMAL(12,3) NOT NULL,
    "actual" DECIMAL(12,3),
    "theoretical" DECIMAL(12,3) NOT NULL,
    "voided_cooked" DECIMAL(12,3) NOT NULL,
    "variance" DECIMAL(12,3),
    "variance_pct" DECIMAL(9,2),
    "tolerance_pct" DECIMAL(5,2) NOT NULL,
    "unit_cost" DECIMAL(18,8),
    "loss_amount" DECIMAL(14,2),
    "status" "LossVarianceStatus" NOT NULL,
    "void_outcomes" JSONB NOT NULL,
    "dish_breakdown" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loss_variances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "loss_analyses_count_id_key" ON "loss_analyses"("count_id");

-- CreateIndex
CREATE INDEX "loss_analyses_restaurant_id_computed_at_idx" ON "loss_analyses"("restaurant_id", "computed_at");

-- CreateIndex
CREATE UNIQUE INDEX "loss_variances_line_id_key" ON "loss_variances"("line_id");

-- CreateIndex
CREATE INDEX "loss_variances_restaurant_id_stock_item_id_window_end_idx" ON "loss_variances"("restaurant_id", "stock_item_id", "window_end");

-- CreateIndex
CREATE INDEX "loss_variances_restaurant_id_status_idx" ON "loss_variances"("restaurant_id", "status");

-- CreateIndex
CREATE INDEX "loss_variances_previous_line_id_idx" ON "loss_variances"("previous_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "loss_variances_analysis_id_stock_item_id_key" ON "loss_variances"("analysis_id", "stock_item_id");

-- AddForeignKey
ALTER TABLE "loss_analyses" ADD CONSTRAINT "loss_analyses_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_analyses" ADD CONSTRAINT "loss_analyses_count_id_fkey" FOREIGN KEY ("count_id") REFERENCES "stock_counts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_variances" ADD CONSTRAINT "loss_variances_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_variances" ADD CONSTRAINT "loss_variances_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "loss_analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_variances" ADD CONSTRAINT "loss_variances_stock_item_id_fkey" FOREIGN KEY ("stock_item_id") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_variances" ADD CONSTRAINT "loss_variances_line_id_fkey" FOREIGN KEY ("line_id") REFERENCES "stock_count_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_variances" ADD CONSTRAINT "loss_variances_previous_line_id_fkey" FOREIGN KEY ("previous_line_id") REFERENCES "stock_count_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written: quantities a variance window reads are never negative.
ALTER TABLE "loss_variances"
  ADD CONSTRAINT "loss_variances_quantities_non_negative"
  CHECK ("received" >= 0 AND "waste" >= 0 AND "closing" >= 0 AND "theoretical" >= 0 AND "voided_cooked" >= 0);
