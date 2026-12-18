-- CreateEnum
CREATE TYPE "TaxClass" AS ENUM ('GST', 'LIQUOR_VAT');

-- AlterEnum
ALTER TYPE "AuthRateLimitAction" ADD VALUE 'BILL_APPROVAL_PIN';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "BillEventKind" ADD VALUE 'SERVICE_CHARGE_REMOVED';
ALTER TYPE "BillEventKind" ADD VALUE 'SERVICE_CHARGE_RESTORED';
ALTER TYPE "BillEventKind" ADD VALUE 'ITEM_COMPED';

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "liquor_vat_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "service_charge_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "service_charge_percent" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "approval_pin_hash" VARCHAR(255);

-- AlterTable
ALTER TABLE "menu_categories" ADD COLUMN     "tax_class" "TaxClass" NOT NULL DEFAULT 'GST';

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "comped_quantity" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tax_class_snapshot" "TaxClass";

-- AlterTable
ALTER TABLE "bills" ADD COLUMN     "comp_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "discount_approved_by_id" UUID,
ADD COLUMN     "gst_taxable_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "service_charge_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "service_charge_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "service_charge_removed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "vat_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "vat_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "vat_taxable_amount" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "bill_events" ADD COLUMN     "approved_by_id" UUID;

-- CreateIndex
CREATE INDEX "bills_discount_approved_by_id_idx" ON "bills"("discount_approved_by_id");

-- CreateIndex
CREATE INDEX "bill_events_approved_by_id_idx" ON "bill_events"("approved_by_id");

-- AddForeignKey
ALTER TABLE "bills" ADD CONSTRAINT "bills_discount_approved_by_id_fkey" FOREIGN KEY ("discount_approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_events" ADD CONSTRAINT "bill_events_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- REST-133: hand-written data moves.
-- Existing bills were all-GST; keep the GST report's taxable value right.
UPDATE "bills" SET "gst_taxable_amount" = "subtotal" - "discount_amount";

-- Approval permission for seeded Manager roles (mirrors 20261201100000_void_permissions).
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT ro."id", 'bill:approve-discount'
FROM "roles" ro
WHERE ro."is_system" = true AND ro."is_owner" = false AND ro."name" = 'MANAGER'
ON CONFLICT DO NOTHING;
