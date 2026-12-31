-- CreateEnum
CREATE TYPE "SupplierPriceSource" AS ENUM ('MANUAL', 'ACCEPTED', 'RATE_CARD');

-- CreateEnum
CREATE TYPE "SupplierPriceReview" AS ENUM ('OPEN', 'ACCEPTED', 'KEPT');

-- AlterTable
ALTER TABLE "inventory_receipt_lines" ADD COLUMN     "price_review" "SupplierPriceReview",
ADD COLUMN     "price_reviewed_at" TIMESTAMPTZ(6),
ADD COLUMN     "price_reviewed_by_id" UUID,
ADD COLUMN     "set_package_quantity" DECIMAL(12,3),
ADD COLUMN     "set_package_unit" "Unit",
ADD COLUMN     "set_unit" "InventorySupplyUnit",
ADD COLUMN     "set_unit_cost" DECIMAL(18,8);

-- AlterTable
ALTER TABLE "inventory_suppliers" ADD COLUMN     "credit_days" INTEGER,
ADD COLUMN     "delivery_days" VARCHAR(100) NOT NULL DEFAULT '',
ADD COLUMN     "minimum_order" DECIMAL(12,2),
ADD COLUMN     "payment_details" VARCHAR(500) NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "inventory_supplier_prices" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "stock_item_id" UUID NOT NULL,
    "unit_cost" DECIMAL(18,8) NOT NULL,
    "unit" "InventorySupplyUnit" NOT NULL,
    "package_quantity" DECIMAL(12,3),
    "package_unit" "Unit",
    "source" "SupplierPriceSource" NOT NULL,
    "actor_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "superseded_at" TIMESTAMPTZ(6),

    CONSTRAINT "inventory_supplier_prices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inventory_supplier_prices_restaurant_id_stock_item_id_creat_idx" ON "inventory_supplier_prices"("restaurant_id", "stock_item_id", "created_at");

-- CreateIndex
CREATE INDEX "inventory_supplier_prices_supplier_id_stock_item_id_idx" ON "inventory_supplier_prices"("supplier_id", "stock_item_id");

-- CreateIndex
CREATE INDEX "inventory_receipt_lines_price_review_idx" ON "inventory_receipt_lines"("price_review");

-- AddForeignKey
ALTER TABLE "inventory_supplier_prices" ADD CONSTRAINT "inventory_supplier_prices_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_supplier_prices" ADD CONSTRAINT "inventory_supplier_prices_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "inventory_suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_supplier_prices" ADD CONSTRAINT "inventory_supplier_prices_stock_item_id_fkey" FOREIGN KEY ("stock_item_id") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_supplier_prices" ADD CONSTRAINT "inventory_supplier_prices_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_receipt_lines" ADD CONSTRAINT "inventory_receipt_lines_price_reviewed_by_id_fkey" FOREIGN KEY ("price_reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One current set price per supplier and ingredient. Prisma cannot express partial unique indexes
-- in the schema, so it lives here.
CREATE UNIQUE INDEX "inventory_supplier_prices_one_current"
  ON "inventory_supplier_prices" ("supplier_id", "stock_item_id")
  WHERE "superseded_at" IS NULL;
